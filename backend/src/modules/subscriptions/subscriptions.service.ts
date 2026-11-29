import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { CHECKOUT_WINDOW_MS, isTerminal } from './constants.js';
import {
  planNotAvailable,
  subscriptionExists,
  subscriptionNotCancellable,
  subscriptionNotFound,
  subscriptionSignatureInvalid,
} from './errors.js';
import {
  SUBSCRIPTION_PROVIDER,
  type SubscriptionProvider,
} from './provider/subscription-provider.js';
import {
  SUBSCRIPTIONS_REPOSITORY,
  type AuditBuilder,
  type PlanRecord,
  type SubscriptionRecord,
  type SubscriptionsRepository,
} from './repositories/subscriptions.repository.js';
import { evaluateEntitlement } from './subscription-state.js';
import { SubscriptionSyncService } from './subscription-sync.service.js';
import {
  toChargeView,
  toPublicPlan,
  toSubscriptionView,
  type ChargeView,
  type PublicPlanView,
  type SubscriptionView,
} from './subscription-view.js';
import type {
  CancelSubscriptionBody,
  ChargesQuery,
  CreateSubscriptionBody,
  VerifySubscriptionBody,
} from './dto/schemas.js';

export interface MyPremium {
  premium: boolean;
  /** Where the entitlement comes from; null when there is none. */
  source: 'subscription' | 'grant' | null;
  /** When the current entitlement ends (the paid period or the grant), when known. */
  currentPeriodEnd: string | null;
  /** The subscription to show: the one that gives premium, else the open one, else the latest. */
  subscription: SubscriptionView | null;
}

export interface CheckoutStart {
  subscriptionId: string;
  providerSubscriptionId: string;
  keyId: string;
}

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** What an admin cancel writes into the audit row. */
export interface CancelAudit {
  actorId: string;
  meta: AuditMeta;
  reason?: string | undefined;
}

/**
 * The customer side of premium subscriptions (decision 12). The browser never moves state: `create` only opens a gateway
 * subscription for checkout, `verify` is a hint that asks the gateway what really happened, and the webhooks / reconcile do
 * the rest. Somebody else's subscription is a 404, never a 403.
 */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger('Subscriptions');
  private readonly clock: Clock;

  constructor(
    @Inject(SUBSCRIPTIONS_REPOSITORY) private readonly repo: SubscriptionsRepository,
    @Inject(SUBSCRIPTION_PROVIDER) private readonly provider: SubscriptionProvider,
    private readonly sync: SubscriptionSyncService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  // ------------------------------------------------------------------------------------------------ public
  /** Only plans that exist at the gateway (synced) and are active. */
  async plans(): Promise<PublicPlanView[]> {
    const plans = await this.repo.listPlans({ activeOnly: true });
    return plans.filter((p) => p.razorpayPlanId).map(toPublicPlan);
  }

  // ------------------------------------------------------------------------------------------------ me
  async me(user: AuthUser): Promise<MyPremium> {
    const now = this.clock();
    const [subs, grants] = await Promise.all([
      this.repo.listForUser(user.id, 20),
      this.repo.listActiveGrants(user.id, now),
    ]);
    const ent = evaluateEntitlement(subs, grants, now);
    const shown =
      subs.find((s) => s.id === ent.subscriptionId) ??
      subs.find((s) => !isTerminal(s.status)) ??
      subs[0] ??
      null;
    return {
      premium: ent.premium,
      source: ent.source,
      currentPeriodEnd: ent.until ? ent.until.toISOString() : null,
      subscription: shown ? await this.view(shown) : null,
    };
  }

  async charges(user: AuthUser, q: ChargesQuery): Promise<Page<ChargeView>> {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      validate: isCursor,
      maxLimit: 50,
    });
    const rows = await this.repo.listChargesForUser(user.id, {
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.paidAt.toISOString(), id: r.id }));
    return { items: built.items.map(toChargeView), nextCursor: built.nextCursor };
  }

  // ------------------------------------------------------------------------------------------------ create
  /**
   * Opens a gateway subscription for the chosen plan and returns what Razorpay Checkout (subscription mode) needs. One
   * non-terminal subscription per user: an unfinished checkout of the SAME plan is reused (a retry or a second tab), an
   * unfinished one of ANOTHER plan is cancelled first, anything further along is a 409 SUBSCRIPTION_EXISTS.
   */
  async create(user: AuthUser, body: CreateSubscriptionBody): Promise<CheckoutStart> {
    const plan = await this.repo.findPlanByCode(body.planCode);
    if (!plan || !plan.isActive || !plan.razorpayPlanId) throw planNotAvailable();

    const now = this.clock();
    const open = await this.repo.findOpenForUser(user.id);
    if (open) {
      if (open.status !== 'created') throw subscriptionExists();
      const fresh = now.getTime() - open.createdAt.getTime() < CHECKOUT_WINDOW_MS;
      if (open.planId === plan.id && fresh) return this.checkout(open);
      await this.abandon(open);
    }

    const created = await this.provider.createSubscription({
      planId: plan.razorpayPlanId,
      totalCount: plan.totalCount,
      customerNotify: true,
      expireBy: new Date(now.getTime() + CHECKOUT_WINDOW_MS),
      notes: { user_id: user.id, plan_code: plan.code },
    });
    const row = await this.repo.createSubscription({
      userId: user.id,
      planId: plan.id,
      provider: this.provider.name,
      providerSubscriptionId: created.subscriptionId,
      status: 'created',
      totalCount: plan.totalCount,
      paidCount: 0,
      remainingCount: plan.totalCount,
      expireBy: new Date(now.getTime() + CHECKOUT_WINDOW_MS),
    });
    if (row === 'open_exists') {
      // A parallel request won: this gateway subscription must not stay open for payment.
      await this.provider
        .cancelSubscription(created.subscriptionId, { atCycleEnd: false })
        .catch(() => this.logger.warn('could not cancel a duplicate checkout subscription'));
      throw subscriptionExists();
    }
    return this.checkout(row);
  }

  private checkout(s: SubscriptionRecord): CheckoutStart {
    return {
      subscriptionId: s.id,
      providerSubscriptionId: s.providerSubscriptionId,
      keyId: this.provider.keyId,
    };
  }

  /** Cancels an unfinished checkout so a new one can start. A gateway refusal is resolved by reading the gateway. */
  private async abandon(open: SubscriptionRecord): Promise<void> {
    try {
      const snap = await this.provider.cancelSubscription(open.providerSubscriptionId, {
        atCycleEnd: false,
      });
      await this.sync.applySnapshot(open.id, snap, { source: 'cancel' });
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      const after = await this.sync.refresh(open, 'fetch');
      if (!after || !isTerminal(after.after.status)) throw err;
    }
  }

  // ------------------------------------------------------------------------------------------------ verify
  /**
   * The Checkout callback `{ razorpay_payment_id, razorpay_subscription_id, razorpay_signature }`. The signature is
   * HMAC-SHA256 over `payment_id|subscription_id` with the key secret, and the subscription id is OURS (never the one the
   * browser sent). It is a HINT: on success we read the subscription from the gateway and apply it, so the page shows
   * "active" without waiting for the webhook; the gateway decides, not the browser. A gateway outage here is not an error:
   * the webhook and the reconcile job catch up.
   */
  async verify(
    user: AuthUser,
    id: string,
    body: VerifySubscriptionBody,
  ): Promise<SubscriptionView> {
    const sub = await this.repo.findOwnedSubscription(user.id, id);
    if (!sub) throw subscriptionNotFound();
    if (body.razorpaySubscriptionId && body.razorpaySubscriptionId !== sub.providerSubscriptionId) {
      throw subscriptionSignatureInvalid();
    }
    const ok = this.provider.verifyCheckoutSignature({
      paymentId: body.razorpayPaymentId,
      subscriptionId: sub.providerSubscriptionId,
      signature: body.razorpaySignature,
    });
    if (!ok) throw subscriptionSignatureInvalid();
    try {
      const res = await this.sync.refresh(sub, 'verify');
      return this.view(res?.after ?? sub);
    } catch (err) {
      this.logger.warn(
        `verify of subscription ${sub.id}: gateway read failed (${err instanceof Error ? err.message : 'error'})`,
      );
      return this.view(sub);
    }
  }

  // ------------------------------------------------------------------------------------------------ cancel
  async cancel(
    user: AuthUser,
    id: string,
    body: CancelSubscriptionBody,
  ): Promise<SubscriptionView> {
    const sub = await this.repo.findOwnedSubscription(user.id, id);
    if (!sub) throw subscriptionNotFound();
    return this.view(await this.cancelSubscription(sub, body.atCycleEnd, user.id));
  }

  /**
   * Cancels at the gateway and applies what it answers. Terminal subscriptions are returned as they are (idempotent). A
   * cycle-end cancel is only possible while a paid cycle runs (`active`, not the final cycle): anything else is cancelled
   * now, and our model keeps honouring the paid period either way (decision 11). `audit` makes it an admin action: the
   * audit row is committed in the same transaction as the state change.
   */
  async cancelSubscription(
    sub: SubscriptionRecord,
    atCycleEnd: boolean,
    actorId: string,
    audit?: CancelAudit,
  ): Promise<SubscriptionRecord> {
    if (isTerminal(sub.status)) return sub;
    if (atCycleEnd && sub.cancelAtCycleEnd) return sub;
    let effective = atCycleEnd && sub.status === 'active' && sub.paidCount < sub.totalCount;

    let snapshot;
    try {
      snapshot = await this.provider.cancelSubscription(sub.providerSubscriptionId, {
        atCycleEnd: effective,
      });
    } catch (err) {
      if (!(err instanceof HttpException) || err.getStatus() !== 502) throw err;
      // The gateway refused (already cancelled / expired, or a cycle-end cancel it does not allow right now): read it.
      const after = await this.sync.refresh(sub, 'fetch');
      if (after && isTerminal(after.after.status)) return after.after;
      if (!effective) throw subscriptionNotCancellable(sub.status);
      effective = false;
      snapshot = await this.provider.cancelSubscription(sub.providerSubscriptionId, {
        atCycleEnd: false,
      });
    }

    const now = this.clock();
    const build: AuditBuilder<SubscriptionRecord> | null = audit
      ? (before, after) => ({
          action: 'subscription.cancel',
          targetType: 'subscription',
          targetId: (after ?? before)?.id ?? sub.id,
          requestId: audit.meta.requestId,
          ip: audit.meta.ip,
          before: auditSummary(before),
          after: { ...auditSummary(after), atCycleEnd: effective, reason: audit.reason ?? null },
        })
      : null;
    const res = await this.sync.applySnapshot(sub.id, snapshot, {
      source: 'cancel',
      ...(build && audit ? { audit: { actorId: audit.actorId, build } } : {}),
      extra: (cur, reduced) => ({
        cancelledBy: actorId,
        cancelRequestedAt: cur.cancelRequestedAt ?? now,
        cancelAtCycleEnd: effective && !isTerminal(reduced.patch.status ?? cur.status),
      }),
    });
    return res?.after ?? sub;
  }

  // ------------------------------------------------------------------------------------------------ helpers
  private async view(s: SubscriptionRecord): Promise<SubscriptionView> {
    const plan = (await this.repo.findPlanById(s.planId)) as PlanRecord;
    return toSubscriptionView(s, plan);
  }
}

/** Audit summary: ids, state and counters only (the redactor blanks anything that looks personal). */
export const auditSummary = (s: SubscriptionRecord | null) =>
  s && {
    userId: s.userId,
    planId: s.planId,
    status: s.status,
    paidCount: s.paidCount,
    cancelAtCycleEnd: s.cancelAtCycleEnd,
    currentPeriodEnd: s.currentPeriodEnd,
  };

import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { MAX_GRANT_MS } from './constants.js';
import type {
  AdminCancelBody,
  AdminListQueryInput,
  CreateGrantBody,
  GrantsQuery,
} from './dto/schemas.js';
import { grantNotFound, grantUntilInvalid, subscriptionNotFound, userNotFound } from './errors.js';
import {
  SUBSCRIPTION_PROVIDER,
  type SubscriptionProvider,
} from './provider/subscription-provider.js';
import {
  SUBSCRIPTIONS_REPOSITORY,
  type AuditBuilder,
  type GrantRecord,
  type PlanRecord,
  type SubscriptionRecord,
  type SubscriptionsRepository,
} from './repositories/subscriptions.repository.js';
import { evaluateEntitlement } from './subscription-state.js';
import { SubscriptionsService } from './subscriptions.service.js';
import {
  toAdminPlan,
  toAdminSubscription,
  toChargeView,
  toGrantView,
  type AdminPlanView,
  type AdminSubscriptionView,
  type ChargeView,
  type GrantView,
} from './subscription-view.js';

export interface PlanSyncResult {
  code: string;
  /** `created`: made at the gateway now. `already_synced`: nothing to do. `failed`: see `error`. */
  outcome: 'created' | 'already_synced' | 'failed';
  razorpayPlanId: string | null;
  /** A synced plan whose gateway copy differs from ours (plans are immutable: create a new plan code). */
  drift: string | null;
  error: string | null;
}

export interface AdminSubscriptionDetail {
  subscription: AdminSubscriptionView;
  plan: AdminPlanView;
  charges: ChargeView[];
  entitlement: { premium: boolean; source: 'subscription' | 'grant' | null; until: string | null };
}

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

const grantAudit = (g: GrantRecord | null) =>
  g && {
    userId: g.userId,
    grantedUntil: g.grantedUntil,
    // The redactor blanks keys named like names/emails; the reason is free text from an admin, kept as is.
    reason: g.reason,
    revokedAt: g.revokedAt,
  };

const planAudit = (p: PlanRecord | null) =>
  p && {
    code: p.code,
    razorpayPlanId: p.razorpayPlanId,
    amountPaise: p.amountPaise,
    period: p.period,
  };

/**
 * Admin side of subscriptions (`subscriptions.manage`): plan sync, the subscription list and detail, cancel, and
 * complimentary premium grants. Every write is audited in the same transaction as the change. No user contact details are
 * returned: ids and the money trail only.
 */
@Injectable()
export class SubscriptionsAdminService {
  private readonly logger = new Logger('SubscriptionsAdmin');
  private readonly clock: Clock;

  constructor(
    @Inject(SUBSCRIPTIONS_REPOSITORY) private readonly repo: SubscriptionsRepository,
    @Inject(SUBSCRIPTION_PROVIDER) private readonly provider: SubscriptionProvider,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    private readonly subscriptions: SubscriptionsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  // ------------------------------------------------------------------------------------------------ plans
  async plans(): Promise<AdminPlanView[]> {
    return (await this.repo.listPlans()).map(toAdminPlan);
  }

  /**
   * Creates, at the gateway, every active plan that has no Razorpay plan id yet (plans are immutable there, so this only
   * ever creates), and records the ids. Safe to run again: a synced plan is only READ back and compared (`drift`). One failing
   * plan does not stop the other; "not configured" aborts the whole call (503).
   */
  async syncPlans(actor: AuthUser, meta: AuditMeta): Promise<{ plans: PlanSyncResult[] }> {
    const results: PlanSyncResult[] = [];
    for (const plan of await this.repo.listPlans({ activeOnly: true })) {
      try {
        if (plan.razorpayPlanId) {
          results.push(await this.checkSynced(plan));
          continue;
        }
        const created = await this.provider.createPlan({
          code: plan.code,
          name: plan.name,
          period: plan.period,
          amountPaise: plan.amountPaise,
          currency: plan.currency,
        });
        const build: AuditBuilder<PlanRecord> = (before, after) => ({
          action: 'subscription_plan.sync',
          targetType: 'subscription_plan',
          targetId: (after ?? before)?.id ?? plan.id,
          requestId: meta.requestId,
          ip: meta.ip,
          before: planAudit(before),
          after: planAudit(after),
        });
        const marked = await this.repo.markPlanSynced(
          plan.id,
          created.planId,
          this.clock(),
          actor.id,
          build,
        );
        if (marked === 'already_synced' || marked === null) {
          // A parallel sync won; our gateway plan is an unused duplicate (harmless, visible in the dashboard).
          this.logger.warn(`plan ${plan.code}: a parallel sync already recorded a gateway plan`);
          results.push({
            code: plan.code,
            outcome: 'already_synced',
            razorpayPlanId: null,
            drift: null,
            error: null,
          });
        } else {
          results.push({
            code: plan.code,
            outcome: 'created',
            razorpayPlanId: marked.razorpayPlanId,
            drift: null,
            error: null,
          });
        }
      } catch (err) {
        if (err instanceof HttpException && codeOf(err) === 'SUBSCRIPTIONS_NOT_CONFIGURED')
          throw err;
        results.push({
          code: plan.code,
          outcome: 'failed',
          razorpayPlanId: plan.razorpayPlanId,
          drift: null,
          error: err instanceof HttpException ? `${codeOf(err) ?? 'HTTP'}` : 'error',
        });
      }
    }
    return { plans: results };
  }

  private async checkSynced(plan: PlanRecord): Promise<PlanSyncResult> {
    const base = {
      code: plan.code,
      outcome: 'already_synced' as const,
      razorpayPlanId: plan.razorpayPlanId,
      error: null,
    };
    try {
      const remote = await this.provider.fetchPlan(plan.razorpayPlanId!);
      const drift =
        remote.amountPaise !== plan.amountPaise
          ? `amount: ours ${plan.amountPaise}, gateway ${remote.amountPaise}`
          : remote.period !== plan.period
            ? `period: ours ${plan.period}, gateway ${remote.period ?? 'other'}`
            : null;
      return { ...base, drift };
    } catch (err) {
      if (err instanceof HttpException && codeOf(err) === 'SUBSCRIPTIONS_NOT_CONFIGURED') throw err;
      return { ...base, drift: 'could not be read from the gateway' };
    }
  }

  // ------------------------------------------------------------------------------------------------ subscriptions
  async list(q: AdminListQueryInput): Promise<Page<AdminSubscriptionView>> {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      validate: isCursor,
      maxLimit: 50,
    });
    const rows = await this.repo.listForAdmin({
      ...(q.status ? { status: q.status } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.plan ? { planCode: q.plan } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    const plans = new Map((await this.repo.listPlans()).map((p) => [p.id, p]));
    return {
      items: built.items.map((s) => toAdminSubscription(s, plans.get(s.planId)!)),
      nextCursor: built.nextCursor,
    };
  }

  async get(id: string): Promise<AdminSubscriptionDetail> {
    const sub = await this.repo.findSubscription(id);
    if (!sub) throw subscriptionNotFound();
    return this.detail(sub);
  }

  /** Admin cancel (audited in the same transaction as the state change). */
  async cancel(
    actor: AuthUser,
    id: string,
    body: AdminCancelBody,
    meta: AuditMeta,
  ): Promise<AdminSubscriptionDetail> {
    const sub = await this.repo.findSubscription(id);
    if (!sub) throw subscriptionNotFound();
    const after = await this.subscriptions.cancelSubscription(sub, body.atCycleEnd, actor.id, {
      actorId: actor.id,
      meta,
      reason: body.reason,
    });
    return this.detail(after);
  }

  private async detail(sub: SubscriptionRecord): Promise<AdminSubscriptionDetail> {
    const now = this.clock();
    const [plan, charges, subs, grants] = await Promise.all([
      this.repo.findPlanById(sub.planId),
      this.repo.listChargesForSubscription(sub.id, 50),
      this.repo.listForUser(sub.userId, 20),
      this.repo.listActiveGrants(sub.userId, now),
    ]);
    const ent = evaluateEntitlement(subs, grants, now);
    return {
      subscription: toAdminSubscription(sub, plan!),
      plan: toAdminPlan(plan!),
      charges: charges.map(toChargeView),
      entitlement: {
        premium: ent.premium,
        source: ent.source,
        until: ent.until ? ent.until.toISOString() : null,
      },
    };
  }

  // ------------------------------------------------------------------------------------------------ grants
  async listGrants(q: GrantsQuery): Promise<{ items: GrantView[] }> {
    const rows = await this.repo.listGrants({
      ...(q.userId ? { userId: q.userId } : {}),
      limit: q.limit,
    });
    return { items: rows.map(toGrantView) };
  }

  async createGrant(actor: AuthUser, body: CreateGrantBody, meta: AuditMeta): Promise<GrantView> {
    const now = this.clock();
    if (
      body.until.getTime() <= now.getTime() ||
      body.until.getTime() > now.getTime() + MAX_GRANT_MS
    ) {
      throw grantUntilInvalid();
    }
    if (!(await this.users.findById(body.userId))) throw userNotFound();
    const grant = await this.repo.createGrant(
      { userId: body.userId, grantedUntil: body.until, reason: body.reason },
      actor.id,
      (before, after) => ({
        action: 'premium_grant.create',
        targetType: 'premium_grant',
        targetId: (after ?? before)?.id ?? '',
        requestId: meta.requestId,
        ip: meta.ip,
        before: grantAudit(before),
        after: grantAudit(after),
      }),
    );
    return toGrantView(grant);
  }

  /** `DELETE /admin/premium-grants/:id`: revokes (the row is kept). Idempotent. */
  async revokeGrant(actor: AuthUser, id: string, meta: AuditMeta): Promise<void> {
    const res = await this.repo.revokeGrant(id, this.clock(), actor.id, (before, after) => ({
      action: 'premium_grant.revoke',
      targetType: 'premium_grant',
      targetId: (after ?? before)?.id ?? id,
      requestId: meta.requestId,
      ip: meta.ip,
      before: grantAudit(before),
      after: grantAudit(after),
    }));
    if (res === null) throw grantNotFound();
  }
}

const codeOf = (err: HttpException): string | null => {
  const body = err.getResponse();
  return typeof body === 'object' && body !== null && 'code' in body ? String(body.code) : null;
};

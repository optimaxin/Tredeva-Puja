import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { SubscriptionWebhookEvent } from '../bookings/payments/subscription-events.js';
import { RECONCILE_BATCH, RECONCILE_STALE_MS } from './constants.js';
import type { ProviderSubscription } from './provider/subscription-provider.js';
import { toProviderSubscription } from './provider/razorpay-subscription.provider.js';
import {
  SUBSCRIPTION_PROVIDER,
  type SubscriptionProvider,
} from './provider/subscription-provider.js';
import {
  SUBSCRIPTIONS_REPOSITORY,
  type AuditBuilder,
  type SubscriptionPatch,
  type SubscriptionRecord,
  type SubscriptionsRepository,
} from './repositories/subscriptions.repository.js';
import { reduceSnapshot, type ReducedSnapshot, type SnapshotSource } from './subscription-state.js';

export interface ApplyOptions {
  source: SnapshotSource;
  /** Provider time of the event; omitted for a fetch / cancel response ("now"). */
  eventAt?: Date;
  /** Written in the same transaction (admin actions). */
  audit?: { actorId: string; build: AuditBuilder<SubscriptionRecord> };
  /** Extra columns written with the snapshot (who asked for a cancel, ...). */
  extra?: (current: SubscriptionRecord, reduced: ReducedSnapshot) => SubscriptionPatch;
}

export interface ApplyResult {
  before: SubscriptionRecord;
  after: SubscriptionRecord;
  reduced: ReducedSnapshot;
}

type Entity = Record<string, string | number | boolean | null>;
const str = (e: Entity | undefined, k: string): string | null =>
  typeof e?.[k] === 'string' ? e[k] : null;
const num = (e: Entity | undefined, k: string): number | null =>
  typeof e?.[k] === 'number' ? e[k] : null;

export interface ReconcileResult {
  checked: number;
  /** The subscription's status moved because of the fetch (a missed or lost webhook). */
  repaired: number;
  receiptsRequeued: number;
  errors: number;
}

/**
 * The one place subscription state changes. Everything funnels through `applySnapshot`: the verified webhook (via
 * `handle`), the browser "verify" hint, the cancel response, the admin refresh and the hourly reconcile. The gateway is the
 * source of truth; the browser callback is only a hint and never moves state by itself.
 */
@Injectable()
export class SubscriptionSyncService {
  private readonly logger = new Logger('SubscriptionSync');
  private readonly clock: Clock;

  constructor(
    @Inject(SUBSCRIPTIONS_REPOSITORY) private readonly repo: SubscriptionsRepository,
    @Inject(SUBSCRIPTION_PROVIDER) private readonly provider: SubscriptionProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Applies a gateway snapshot under a row lock (concurrent events for one subscription are serialised). */
  async applySnapshot(
    id: string,
    snapshot: ProviderSubscription,
    opts: ApplyOptions,
  ): Promise<ApplyResult | null> {
    const now = this.clock();
    const held: { reduced?: ReducedSnapshot } = {};
    const res = await this.repo.mutate(
      id,
      (cur) => {
        const reduced = reduceSnapshot(cur, snapshot, { eventAt: opts.eventAt ?? now, now });
        held.reduced = reduced;
        return { ...reduced.patch, ...opts.extra?.(cur, reduced) };
      },
      opts.audit,
    );
    if (!res || !held.reduced) return null;
    return { ...res, reduced: held.reduced };
  }

  /** Reads the subscription from the gateway and applies it. Gateway errors propagate to the caller. */
  async refresh(
    sub: SubscriptionRecord,
    source: SnapshotSource,
    audit?: ApplyOptions['audit'],
  ): Promise<ApplyResult | null> {
    const snapshot = await this.provider.fetchSubscription(sub.providerSubscriptionId);
    return this.applySnapshot(sub.id, snapshot, { source, ...(audit ? { audit } : {}) });
  }

  // ------------------------------------------------------------------------------------------------ webhook
  /**
   * `subscription.*` webhook (already signature-verified and stored by the Phase 5 intake). Idempotent twice over: the
   * provider event id is claimed in `subscription_webhook_events` (a redelivery is a no-op) and the state machine itself is
   * order-tolerant; a charge is unique on the provider payment id. Throws (so the job retries) only on infrastructure errors.
   */
  async handle(event: SubscriptionWebhookEvent): Promise<{ owned: boolean; note?: string | null }> {
    if (!event.event.startsWith('subscription.')) return { owned: false };
    const providerId = str(event.subscription, 'id');
    if (!providerId) return { owned: true, note: 'no_subscription_in_event' };
    const sub = await this.repo.findByProviderId(providerId);
    // Not ours (another product on the same gateway account) or created by hand in the dashboard: acknowledged.
    if (!sub) return { owned: true, note: 'unknown_subscription' };

    const eventAt = event.createdAt ? new Date(event.createdAt * 1000) : null;
    const { claimed } = await this.repo.claimWebhookEvent({
      eventId: event.eventId,
      eventType: event.event,
      providerSubscriptionId: providerId,
      eventCreatedAt: eventAt,
    });
    if (!claimed) return { owned: true, note: 'duplicate_event' };

    try {
      const snapshot = toProviderSubscription(
        event.subscription as unknown as Parameters<typeof toProviderSubscription>[0],
      );
      const applied = await this.applySnapshot(sub.id, snapshot, {
        source: 'webhook',
        eventAt: eventAt ?? this.clock(),
      });
      let outcome = applied?.reduced.stale ? 'stale_snapshot' : 'applied';
      const charged = await this.recordCharge(sub, event, snapshot);
      if (charged) outcome += `+charge_${charged}`;
      await this.repo.finishWebhookEvent(event.eventId, outcome, this.clock());
      // The Phase 5 webhook row keeps the note in `last_error`: only things that were NOT a plain apply are worth a note.
      return { owned: true, note: outcome.startsWith('applied') ? null : outcome };
    } catch (err) {
      await this.repo.failWebhookEvent(
        event.eventId,
        err instanceof Error ? err.message : 'processing failed',
      );
      throw err;
    }
  }

  /**
   * A captured recurring payment in the event becomes a `subscription_charges` row (unique on the provider payment id, so
   * `activated` + `charged` carrying the same first payment make ONE row) and queues the receipt e-mail. Returns
   * `new | known | skipped`.
   */
  private async recordCharge(
    sub: SubscriptionRecord,
    event: SubscriptionWebhookEvent,
    snapshot: ProviderSubscription,
  ): Promise<'new' | 'known' | 'skipped'> {
    const p = event.payment;
    const paymentId = str(p, 'id');
    if (!paymentId) return 'skipped';
    const status = str(p, 'status');
    const isCharged = event.event === 'subscription.charged';
    // `charged` means a charge succeeded; the other events only count when the payment itself says captured.
    if (status === 'failed' || (!isCharged && status !== 'captured')) return 'skipped';
    if (
      !['subscription.charged', 'subscription.activated', 'subscription.completed'].includes(
        event.event,
      )
    ) {
      return 'skipped';
    }
    const amount = num(p, 'amount');
    if (amount === null || !Number.isInteger(amount) || amount <= 0) {
      this.logger.warn(`subscription ${sub.id}: ${event.event} payment without a usable amount`);
      return 'skipped';
    }
    const created = num(p, 'created_at');
    const { inserted } = await this.repo.insertCharge(
      {
        subscriptionId: sub.id,
        userId: sub.userId,
        providerPaymentId: paymentId,
        amountPaise: amount,
        currency: 'INR',
        status: 'captured',
        method: str(p, 'method'),
        periodStart: snapshot.currentStart,
        periodEnd: snapshot.currentEnd,
        paidAt: created ? new Date(created * 1000) : this.clock(),
        providerEventId: event.eventId,
      },
      (chargeId) => [
        {
          topic: OUTBOX_TOPIC.subscriptionReceipt,
          payload: { chargeId },
          dedupeKey: `subscription-receipt:${chargeId}`,
        },
      ],
    );
    return inserted ? 'new' : 'known';
  }

  // ------------------------------------------------------------------------------------------------ reconcile
  /**
   * The hourly pass (`subscriptions.reconcile`): open subscriptions we have not heard about for 24 h are read from the
   * gateway and applied (a lost webhook or a webhook that arrived before we had a row), and receipt e-mails whose job was lost
   * are queued again. Safe to run any time; one failing subscription never stops the others.
   */
  async reconcile(): Promise<ReconcileResult> {
    const now = this.clock();
    const result: ReconcileResult = { checked: 0, repaired: 0, receiptsRequeued: 0, errors: 0 };
    const stale = await this.repo.listStaleOpen(
      new Date(now.getTime() - RECONCILE_STALE_MS),
      RECONCILE_BATCH,
    );
    for (const sub of stale) {
      result.checked++;
      try {
        const res = await this.refresh(sub, 'reconcile');
        if (res?.reduced.statusChanged) {
          result.repaired++;
          this.logger.warn(
            `reconcile moved subscription ${sub.id} ${sub.status} -> ${res.after.status} (a webhook was missed)`,
          );
        }
      } catch (err) {
        result.errors++;
        this.logger.error(
          `reconcile of subscription ${sub.id} failed: ${err instanceof Error ? err.message : 'error'}`,
        );
      }
    }
    const from = new Date(now.getTime() - 7 * 86_400_000);
    const bucket = Math.floor(now.getTime() / 3_600_000);
    for (const c of await this.repo.listChargesWithoutReceipt(
      from,
      new Date(now.getTime() - 900_000),
      100,
    )) {
      await this.repo.enqueueOutbox([
        {
          topic: OUTBOX_TOPIC.subscriptionReceipt,
          payload: { chargeId: c.id },
          dedupeKey: `subscription-receipt-sweep:${c.id}:${bucket}`,
        },
      ]);
      result.receiptsRequeued++;
    }
    if (result.errors > 0) {
      Sentry.captureMessage('subscriptions reconcile had errors', {
        level: 'error',
        extra: { errors: result.errors, checked: result.checked },
      });
    }
    this.logger.log(
      `subscriptions reconcile: checked ${result.checked}, repaired ${result.repaired}, receipts requeued ${result.receiptsRequeued}, errors ${result.errors}`,
    );
    return result;
  }
}

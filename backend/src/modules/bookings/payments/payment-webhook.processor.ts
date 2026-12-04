import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { MetricsService } from '../../../metrics/metrics.service.js';
import type { JobContext } from '../../../queue/job-queue.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { PaymentRecord, WebhookEventRecord } from '../repositories/records.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.js';
import { PaymentsService } from './payments.service.js';
import { PayoutEventRegistry } from './payout-events.js';
import { RefundEventRegistry } from './refund-event-handler.js';
import { SubscriptionEventRegistry } from './subscription-events.js';
import { TempleOrderEventRegistry, type TempleOrderEvent } from './temple-order-events.js';
import type { StoredWebhook } from './webhook-payload.js';

type Entity = Record<string, string | number | boolean | null> | undefined;

/** Business outcomes that retrying cannot change: the effect is recorded (outbox, booking state) and the event is done. */
const FINAL_BUSINESS_ERRORS = new Set(['PAYMENT_AMOUNT_MISMATCH', 'SLOT_UNAVAILABLE']);

const str = (e: Entity, k: string): string | null => (typeof e?.[k] === 'string' ? e[k] : null);
const num = (e: Entity, k: string): number | null => (typeof e?.[k] === 'number' ? e[k] : null);

/**
 * The slow half of the webhook: runs inside the queue worker. Event handling (docs/PHASE5_CONTRACT.md, 5b notes):
 *
 * | event               | effect                                                                                      |
 * |---------------------|---------------------------------------------------------------------------------------------|
 * | payment.authorized  | created -> authorized (never revives a failed row, never undoes a capture)                  |
 * | payment.failed      | created/authorized/failed -> failed + code; ignored once captured; booking NOT failed       |
 * | payment.captured    | applyCaptured (idempotent); works even after `failed` (out-of-order)                        |
 * | order.paid          | same as captured, from the payment inside the event                                         |
 * | refund.processed    | refunds row -> processed, then RefundEventRegistry (5c)                                     |
 * | refund.failed       | refunds row -> failed (not if already processed), then RefundEventRegistry (5c)             |
 * | payment.* (no row)  | an order that is not a booking: TempleOrderEventRegistry (chadawa / temple puja, Phase 7)  |
 * | transfer.*          | Route transfer state: TempleOrderEventRegistry                                              |
 * | product.route.*,    | linked account state may have changed: TempleOrderEventRegistry re-reads it from the       |
 * | account.*           | provider                                                                                    |
 * | subscription.*      | Razorpay Subscriptions state: SubscriptionEventRegistry (Phase 8c)                          |
 * | payout.*            | RazorpayX payout state: PayoutEventRegistry (Phase 9b)                                      |
 * | anything else       | acknowledged, stored, marked processed with a note                                          |
 */
@Injectable()
export class PaymentWebhookProcessor {
  private readonly logger = new Logger('PaymentWebhookProcessor');

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
    private readonly refunds: RefundEventRegistry,
    private readonly metrics: MetricsService,
    /** Phase 7: orders and Route events that are not Phase 5 bookings (chadawa, temple puja). */
    @Optional() private readonly templeOrders?: TempleOrderEventRegistry,
    /** Phase 8c: `subscription.*` events (premium subscriptions). */
    @Optional() private readonly subscriptionEvents?: SubscriptionEventRegistry,
    /** Phase 9b: `payout.*` events (RazorpayX pandit payouts). */
    @Optional() private readonly payoutEvents?: PayoutEventRegistry,
  ) {}

  /** Queue entry point: marks the event processed, or counts the failure and, on the last try, dead-letters it. */
  async run(eventId: string, ctx: JobContext): Promise<void> {
    const event = await this.repo.findWebhookEvent(eventId);
    if (!event) throw new Error(`webhook event ${eventId} not found`);
    try {
      const note = await this.handle(event);
      await this.repo.markWebhookProcessed(eventId, note);
      this.metrics.webhookProcessed.inc({ event: event.eventType });
    } catch (err) {
      const dead = ctx.isFinalAttempt;
      await this.repo.markWebhookFailed(eventId, describe(err), dead);
      this.metrics.webhookFailed.inc({ event: event.eventType });
      if (dead) {
        this.metrics.webhookDeadLettered.inc();
        Sentry.captureException(err, {
          tags: { webhookEventId: eventId, webhookEvent: event.eventType },
        });
        this.logger.error(
          `webhook ${eventId} (${event.eventType}) dead-lettered: ${describe(err)}`,
        );
      }
      throw err;
    }
  }

  /** Returns a note for events that needed no action. Throws to retry. */
  async handle(event: WebhookEventRecord): Promise<string | null> {
    const hook = event.payload as unknown as StoredWebhook;
    try {
      switch (event.eventType) {
        case 'payment.authorized':
          return await this.authorized(hook.payment, event.eventId);
        case 'payment.failed':
          return await this.failed(hook.payment, event.eventId);
        case 'payment.captured':
        case 'order.paid':
          return await this.captured(hook.payment, event.eventId);
        case 'refund.processed':
          return await this.refund(hook.refund, 'processed', event.eventId);
        case 'refund.failed':
          return await this.refund(hook.refund, 'failed', event.eventId);
        case 'transfer.processed':
        case 'transfer.failed':
        case 'transfer.reversed':
          return await this.transfer(hook.transfer, event);
        case 'product.route.activated':
        case 'product.route.under_review':
        case 'product.route.needs_clarification':
        case 'account.activated':
        case 'account.under_review':
        case 'account.needs_clarification':
        case 'account.updated':
          return await this.linkedAccount(hook, event);
        case 'subscription.authenticated':
        case 'subscription.activated':
        case 'subscription.charged':
        case 'subscription.pending':
        case 'subscription.halted':
        case 'subscription.cancelled':
        case 'subscription.completed':
        case 'subscription.paused':
        case 'subscription.resumed':
        case 'subscription.updated':
          return await this.subscription(hook, event);
        case 'payout.queued':
        case 'payout.pending':
        case 'payout.initiated':
        case 'payout.processing':
        case 'payout.processed':
        case 'payout.reversed':
        case 'payout.failed':
        case 'payout.rejected':
        case 'payout.updated':
          return await this.payout(hook, event);
        default:
          return 'unhandled_event_type';
      }
    } catch (err) {
      const code = err instanceof HttpException ? codeOf(err) : null;
      if (code && FINAL_BUSINESS_ERRORS.has(code)) return code;
      throw err;
    }
  }

  private async paymentFor(p: Entity): Promise<PaymentRecord | null> {
    const orderId = str(p, 'order_id');
    return orderId ? this.repo.findPaymentByOrderId(orderId) : null;
  }

  /** An order that is not a booking payment: Phase 7 owners (chadawa, temple puja) get it, else it is `unknown_order`. */
  private async templeOrder(
    p: Entity,
    event: 'authorized' | 'failed' | 'captured',
    eventId: string,
  ): Promise<string | null> {
    const orderId = str(p, 'order_id');
    if (!this.templeOrders || !orderId) return 'unknown_order';
    const created = num(p, 'created_at');
    return this.templeOrders.dispatch({
      kind: 'payment',
      event,
      eventId,
      orderId,
      paymentId: str(p, 'id'),
      status: str(p, 'status'),
      amountPaise: num(p, 'amount'),
      method: str(p, 'method'),
      capturedAt: created ? new Date(created * 1000) : null,
      errorCode: str(p, 'error_code'),
      errorDescription: str(p, 'error_description'),
    });
  }

  private async transfer(t: Entity, event: WebhookEventRecord): Promise<string | null> {
    const transferId = str(t, 'id');
    if (!transferId) return 'no_transfer_in_event';
    if (!this.templeOrders) return 'unknown_transfer';
    const e: TempleOrderEvent = {
      kind: 'transfer',
      event: event.eventType.slice('transfer.'.length) as 'processed' | 'failed' | 'reversed',
      eventId: event.eventId,
      transferId,
      source: str(t, 'source'),
      recipient: str(t, 'recipient'),
      amountPaise: num(t, 'amount'),
      amountReversedPaise: num(t, 'amount_reversed'),
      status: str(t, 'status'),
      errorCode: str(t, 'error_code'),
      errorDescription: str(t, 'error_description'),
      reference: str(t, 'note_reference'),
    };
    return this.templeOrders.dispatch(e);
  }

  private async linkedAccount(
    hook: StoredWebhook,
    event: WebhookEventRecord,
  ): Promise<string | null> {
    if (!this.templeOrders) return 'unknown_linked_account';
    return this.templeOrders.dispatch({
      kind: 'linked_account',
      event: event.eventType,
      eventId: event.eventId,
      productId: str(hook.merchantProduct, 'id'),
      accountId: str(hook.merchantProduct, 'merchant_id') ?? str(hook.account, 'id'),
    });
  }

  private async subscription(
    hook: StoredWebhook,
    event: WebhookEventRecord,
  ): Promise<string | null> {
    if (!this.subscriptionEvents) return 'no_subscription_handler';
    return this.subscriptionEvents.dispatch({
      kind: 'subscription',
      event: event.eventType,
      eventId: event.eventId,
      createdAt: hook.createdAt ?? null,
      subscription: hook.subscription,
      payment: hook.payment,
    });
  }

  private async payout(hook: StoredWebhook, event: WebhookEventRecord): Promise<string | null> {
    if (!this.payoutEvents) return 'no_payout_handler';
    return this.payoutEvents.dispatch({
      kind: 'payout',
      event: event.eventType,
      eventId: event.eventId,
      createdAt: hook.createdAt ?? null,
      payout: hook.payout,
    });
  }

  private async authorized(p: Entity, eventId: string): Promise<string | null> {
    const row = await this.paymentFor(p);
    const id = str(p, 'id');
    if (!row && id) return this.templeOrder(p, 'authorized', eventId);
    if (!row || !id) return 'unknown_order';
    await this.repo.markPaymentAuthorized(row.id, {
      providerPaymentId: id,
      method: str(p, 'method'),
    });
    return null;
  }

  private async failed(p: Entity, eventId: string): Promise<string | null> {
    const row = await this.paymentFor(p);
    if (!row) return p ? this.templeOrder(p, 'failed', eventId) : 'unknown_order';
    const done = await this.repo.markPaymentFailed(row.id, {
      providerPaymentId: str(p, 'id'),
      method: str(p, 'method'),
      code: str(p, 'error_code'),
      reason: str(p, 'error_description'),
    });
    // null = already captured: a late `failed` never undoes money received.
    if (done) this.metrics.paymentAttempts.inc({ outcome: 'failed' });
    return done ? null : 'ignored_after_capture';
  }

  private async captured(p: Entity, eventId: string): Promise<string | null> {
    const row = await this.paymentFor(p);
    const id = str(p, 'id');
    if (!p) return 'no_payment_in_event';
    if (!row && id) return this.templeOrder(p, 'captured', eventId);
    if (!row || !id) return 'unknown_order';
    // The event is signed by Razorpay, so its payment entity is trusted. If it does not say `captured`, ask the API.
    const status = str(p, 'status');
    const observed =
      status === 'captured' || status === 'refunded' ? p : await this.confirmWithProvider(id, row);
    if (!observed) return 'not_captured_at_provider';
    const created = num(observed, 'created_at');
    await this.payments.applyProviderCapture(
      row,
      {
        paymentId: id,
        amountPaise: num(observed, 'amount') ?? -1,
        method: str(observed, 'method'),
        capturedAt: created ? new Date(created * 1000) : null,
      },
      'webhook',
    );
    this.logger.log(`webhook ${eventId}: capture applied for payment ${row.id}`);
    return null;
  }

  private async confirmWithProvider(paymentId: string, row: PaymentRecord): Promise<Entity> {
    const seen = await this.provider.fetchPayment(paymentId);
    if (seen.status !== 'captured' || seen.orderId !== row.providerOrderId) return undefined;
    return {
      id: seen.paymentId,
      amount: seen.amountPaise,
      method: seen.method,
      status: 'captured',
    };
  }

  private async refund(
    r: Entity,
    kind: 'processed' | 'failed',
    eventId: string,
  ): Promise<string | null> {
    const refundId = str(r, 'id');
    if (!refundId) return 'no_refund_in_event';
    const applied = await this.repo.applyProviderRefundOutcome(refundId, kind);
    await this.refunds.dispatch({
      kind,
      eventId,
      providerRefundId: refundId,
      providerPaymentId: str(r, 'payment_id'),
      amountPaise: num(r, 'amount'),
      refundId: applied?.refund.id ?? null,
      changed: applied?.changed ?? false,
    });
    return applied ? null : 'unknown_refund';
  }
}

const codeOf = (err: HttpException): string | null => {
  const body = err.getResponse();
  return typeof body === 'object' && body !== null && 'code' in body ? String(body.code) : null;
};

const describe = (err: unknown): string => {
  if (err instanceof HttpException) return `${codeOf(err) ?? 'HTTP'}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
};

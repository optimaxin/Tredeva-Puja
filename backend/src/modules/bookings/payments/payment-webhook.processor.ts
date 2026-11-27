import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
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
import { RefundEventRegistry } from './refund-event-handler.js';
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
          return await this.authorized(hook.payment);
        case 'payment.failed':
          return await this.failed(hook.payment);
        case 'payment.captured':
        case 'order.paid':
          return await this.captured(hook.payment, event.eventId);
        case 'refund.processed':
          return await this.refund(hook.refund, 'processed', event.eventId);
        case 'refund.failed':
          return await this.refund(hook.refund, 'failed', event.eventId);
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

  private async authorized(p: Entity): Promise<string | null> {
    const row = await this.paymentFor(p);
    const id = str(p, 'id');
    if (!row || !id) return 'unknown_order';
    await this.repo.markPaymentAuthorized(row.id, {
      providerPaymentId: id,
      method: str(p, 'method'),
    });
    return null;
  }

  private async failed(p: Entity): Promise<string | null> {
    const row = await this.paymentFor(p);
    if (!row) return 'unknown_order';
    const done = await this.repo.markPaymentFailed(row.id, {
      providerPaymentId: str(p, 'id'),
      method: str(p, 'method'),
      code: str(p, 'error_code'),
      reason: str(p, 'error_description'),
    });
    // null = already captured: a late `failed` never undoes money received.
    return done ? null : 'ignored_after_capture';
  }

  private async captured(p: Entity, eventId: string): Promise<string | null> {
    const row = await this.paymentFor(p);
    const id = str(p, 'id');
    if (!row || !id) return p ? 'unknown_order' : 'no_payment_in_event';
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

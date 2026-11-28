import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { BookingTransitions } from '../booking-transitions.service.js';
import { creditNoteDraft } from '../credit-notes/credit-note-outbox.js';
import type { RefundEvent, RefundEventHandler } from '../payments/refund-event-handler.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { RefundRecord } from '../repositories/records.js';

const SYSTEM = { userId: null, role: 'system' } as const;
const HOLDING_MONEY = ['captured', 'partially_refunded', 'refunded'];

/**
 * What happens AFTER a refund's outcome is known (docs/PHASE5_CONTRACT.md, "Cancellation and refund rules"):
 * - processed: the payment becomes `partially_refunded` / `refunded`; the booking becomes `refunded` (event
 *   `refund_completed`) only when EVERYTHING captured has been refunded AND the state machine allows it from the
 *   booking's current status; the customer is told (outbox `refund.processed.email`, once per refund);
 * - failed: visible to ops (Sentry + metric); the booking and payment are untouched and, because a failed refund no
 *   longer counts against the cap, an admin can issue a manual refund.
 * Every step is idempotent, so a replayed `refund.processed` webhook (or the poll fallback racing it) changes nothing twice.
 * Also the `RefundEventHandler` the webhook processor calls (slice 5b extension point).
 */
@Injectable()
export class RefundCompletion implements RefundEventHandler {
  private readonly logger = new Logger('RefundCompletion');

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    private readonly transitions: BookingTransitions,
    private readonly metrics: MetricsService,
  ) {}

  async handle(event: RefundEvent): Promise<void> {
    if (!event.refundId) return;
    if (event.kind === 'processed') return this.onProcessed(event.refundId, event.changed);
    const refund = await this.repo.findRefund(event.refundId);
    if (refund && event.changed) this.onFailed(refund, 'PROVIDER_REPORTED_FAILED');
  }

  /** `changed` is false on a replay: everything below is idempotent, only the counter must not move twice. */
  async onProcessed(refundId: string, changed = true): Promise<void> {
    const refund = await this.repo.findRefund(refundId);
    if (refund?.status !== 'processed') return;
    await this.syncPaymentStatus(refund);
    await this.closeBookingIfFullyRefunded(refund);
    await this.repo.enqueueOutbox([
      {
        topic: 'refund.processed.email',
        payload: { refundId, bookingId: refund.bookingId },
        dedupeKey: `refund-email:${refundId}`,
      },
    ]);
    await this.queueCreditNote(refund);
    if (changed) this.metrics.refundsProcessed.inc();
  }

  /**
   * A processed refund of a booking that HAS an invoice needs a GST credit note (job `credit_note.generate`, one per refund).
   * No invoice, no credit note. A refund processed before the invoice existed is picked up when the invoice is issued, or by
   * the sweep. Whether this refund qualifies (payment that was invoiced) is decided by the job.
   */
  private async queueCreditNote(refund: RefundRecord): Promise<void> {
    if (!(await this.repo.findInvoice(refund.bookingId))) return;
    await this.repo.enqueueOutbox([creditNoteDraft(refund.id, refund.bookingId)]);
  }

  /** The failure is already stored on the row; this makes it loud. */
  onFailed(refund: RefundRecord, code: string): void {
    this.metrics.refundsFailed.inc();
    Sentry.captureMessage('refund failed', {
      level: 'error',
      extra: {
        refundId: refund.id,
        bookingId: refund.bookingId,
        amountPaise: refund.amountPaise,
        code,
      },
    });
    this.logger.error(`refund ${refund.id} of booking ${refund.bookingId} failed: ${code}`);
  }

  private async syncPaymentStatus(refund: RefundRecord): Promise<void> {
    const [payments, refunds] = await Promise.all([
      this.repo.listPayments(refund.bookingId),
      this.repo.listRefunds(refund.bookingId),
    ]);
    const payment = payments.find((p) => p.id === refund.paymentId);
    if (!payment) return;
    const done = refunds
      .filter((r) => r.paymentId === payment.id && r.status === 'processed')
      .reduce((sum, r) => sum + r.amountPaise, 0);
    await this.repo.setPaymentRefundStatus(
      payment.id,
      done >= payment.amountPaise ? 'refunded' : 'partially_refunded',
    );
  }

  private async closeBookingIfFullyRefunded(refund: RefundRecord): Promise<void> {
    const [payments, refunds] = await Promise.all([
      this.repo.listPayments(refund.bookingId),
      this.repo.listRefunds(refund.bookingId),
    ]);
    const captured = payments
      .filter((p) => HOLDING_MONEY.includes(p.status))
      .reduce((sum, p) => sum + p.amountPaise, 0);
    const refunded = refunds
      .filter((r) => r.status === 'processed')
      .reduce((sum, r) => sum + r.amountPaise, 0);
    if (captured === 0 || refunded < captured) return;
    try {
      await this.transitions.apply(refund.bookingId, 'refund_completed', SYSTEM, {
        idempotencyKey: `refund-completed:${refund.bookingId}`,
        reason: 'FULLY_REFUNDED',
        extra: { refundId: refund.id, refundedPaise: refunded },
      });
    } catch (err) {
      // Fully refunded but not from a state that leads to `refunded` (e.g. a confirmed booking refunded by hand): the
      // money is settled and the booking keeps its status.
      if (err instanceof HttpException && err.getStatus() === 409) return;
      throw err;
    }
  }
}

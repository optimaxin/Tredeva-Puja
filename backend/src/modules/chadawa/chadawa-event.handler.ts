import { Inject, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { FakePaymentProvider } from '../bookings/payments/fake-payment.provider.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import {
  TempleOrderEventRegistry,
  type TemplePaymentEvent,
  type TemplePaymentTransferEvent,
  type TempleOrderEvent,
  type TempleOrderEventHandler,
} from '../bookings/payments/temple-order-events.js';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import { ChadawaPaymentStore } from './chadawa-payment.store.js';
import { CHADAWA_REFERENCE_PREFIX } from './constants.js';
import {
  CHADAWA_REPOSITORY,
  type ChadawaRepository,
  type TransactionRecord,
} from './repositories/chadawa.repository.js';

type Result = { owned: boolean; note?: string | null };

/**
 * The webhook owner of chadawa orders and their Route transfers (a `TempleOrderEventHandler`, registered at start-up).
 * The Phase 5 webhook endpoint stays the only endpoint: `PaymentWebhookProcessor` hands over whatever is not a booking.
 *
 * - `payment.authorized`: nothing to record (no status for it).
 * - `payment.failed`: `created | failed -> failed` (the devotee may retry inside the same order); ignored once paid.
 * - `payment.captured` / `order.paid`: the same idempotent capture as the browser callback and reconciliation.
 * - `transfer.processed | failed | reversed`: mirrors `transfer_status`. Capture before transfer is normal.
 */
@Injectable()
export class ChadawaEventHandler implements TempleOrderEventHandler, OnModuleInit {
  readonly owner = 'chadawa' as const;
  private readonly logger = new Logger('ChadawaEvents');
  private readonly clock: Clock;

  constructor(
    private readonly registry: TempleOrderEventRegistry,
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    private readonly split: SplitPaymentService,
    private readonly store: ChadawaPaymentStore,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** DEV ONLY (fake provider): "the devotee paid" for one of their own open chadawa orders. */
  async fakeCapture(userId: string, orderId: string) {
    if (!(this.provider instanceof FakePaymentProvider)) return null;
    const tx = await this.repo.findTransactionByOrderId(orderId);
    if (!tx || tx.userId !== userId) return null;
    const { payment } = this.provider.simulateCapture(orderId);
    const res = await this.split.finaliseCapture(this.store, tx, payment, 'verify', this.clock());
    return { owner: this.owner, outcome: res.outcome, reference: tx.reference };
  }

  async handle(event: TempleOrderEvent): Promise<Result> {
    if (event.kind === 'payment') return this.payment(event);
    if (event.kind === 'transfer') return this.transfer(event);
    return { owned: false };
  }

  private async payment(e: TemplePaymentEvent): Promise<Result> {
    const tx = await this.repo.findTransactionByOrderId(e.orderId);
    if (!tx) return { owned: false };
    switch (e.event) {
      case 'authorized':
        return { owned: true, note: null };
      case 'failed': {
        const done = await this.repo.markFailed(tx.id, {
          providerPaymentId: e.paymentId,
          method: e.method,
          code: e.errorCode,
          reason: e.errorDescription,
        });
        return { owned: true, note: done ? null : 'ignored_after_capture' };
      }
      case 'captured': {
        if (!e.paymentId) return { owned: true, note: 'no_payment_in_event' };
        // The event is signed, so its payment entity is trusted. If it does not say `captured`, ask the API.
        let observed = {
          paymentId: e.paymentId,
          amountPaise: e.amountPaise ?? -1,
          method: e.method,
          capturedAt: e.capturedAt,
        };
        if (e.status !== 'captured' && e.status !== 'refunded') {
          const seen = await this.provider.fetchPayment(e.paymentId);
          if (seen.status !== 'captured' || seen.orderId !== tx.providerOrderId) {
            return { owned: true, note: 'not_captured_at_provider' };
          }
          observed = {
            paymentId: seen.paymentId,
            amountPaise: seen.amountPaise,
            method: seen.method,
            capturedAt: seen.capturedAt,
          };
        }
        const res = await this.split.finaliseCapture(
          this.store,
          tx,
          observed,
          'webhook',
          this.clock(),
        );
        this.logger.log(`webhook ${e.eventId}: chadawa ${tx.reference} ${res.outcome}`);
        return { owned: true, note: res.outcome === 'conflict' ? 'capture_conflict' : null };
      }
    }
  }

  /** The transfer's owner: its id, our `TC-` reference in the transfer notes, or the payment/order it came from. */
  private async ownerOfTransfer(e: TemplePaymentTransferEvent): Promise<TransactionRecord | null> {
    return (
      (await this.repo.findTransactionByTransferId(e.transferId)) ??
      (e.reference?.startsWith(CHADAWA_REFERENCE_PREFIX)
        ? await this.repo.findTransactionByReference(e.reference)
        : null) ??
      (e.source ? await this.repo.findTransactionByPaymentId(e.source) : null) ??
      (e.source ? await this.repo.findTransactionByOrderId(e.source) : null)
    );
  }

  private async transfer(e: TemplePaymentTransferEvent): Promise<Result> {
    const tx = await this.ownerOfTransfer(e);
    if (!tx) {
      // Ours by reference but unknown: acknowledge (retrying cannot create the row). Someone else's: not owned.
      return e.reference?.startsWith(CHADAWA_REFERENCE_PREFIX)
        ? { owned: true, note: 'unknown_transfer' }
        : { owned: false };
    }
    if (e.recipient && e.recipient !== tx.transferAccountId) {
      this.logger.error(
        `transfer ${e.transferId} recipient differs from ${tx.reference}: not applied`,
      );
      return { owned: true, note: 'transfer_recipient_mismatch' };
    }
    const note = await this.split.applyTransferEvent(this.store, tx, e);
    return { owned: true, note };
  }
}

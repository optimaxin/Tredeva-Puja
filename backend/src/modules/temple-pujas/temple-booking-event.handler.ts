import { Inject, Injectable, Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { FakePaymentProvider } from '../bookings/payments/fake-payment.provider.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import {
  TempleOrderEventRegistry,
  type TempleOrderEvent,
  type TempleOrderEventHandler,
  type TemplePaymentEvent,
  type TemplePaymentTransferEvent,
} from '../bookings/payments/temple-order-events.js';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import { TEMPLE_BOOKING_PREFIX } from './constants.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type BookingRecord,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { TempleBookingPaymentStore, asSplit } from './temple-booking-payment.store.js';

type Result = { owned: boolean; note?: string | null };

/**
 * The webhook owner of temple-puja orders and their Route transfers (a `TempleOrderEventHandler`, registered at start-up,
 * owner `temple_puja`). It answers `owned: false` for anything that is not a temple-puja booking (chadawa's handler gets it).
 *
 * - `payment.authorized`: nothing to record.
 * - `payment.failed`: recorded for ops; the booking stays `held` (the same order can be retried); ignored once captured.
 * - `payment.captured` / `order.paid`: the same idempotent capture as the browser callback and reconciliation.
 * - `transfer.processed | failed | reversed`: mirrors `transfer_status`, matched by transfer id, our `TB-` reference in the
 *   transfer notes, or the payment / order it came from.
 */
@Injectable()
export class TempleBookingEventHandler implements TempleOrderEventHandler, OnModuleInit {
  readonly owner = 'temple_puja' as const;
  private readonly logger = new Logger('TempleBookingEvents');
  private readonly clock: Clock;

  constructor(
    private readonly registry: TempleOrderEventRegistry,
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    private readonly split: SplitPaymentService,
    private readonly store: TempleBookingPaymentStore,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** DEV ONLY (fake provider): "the devotee paid" for one of their own open temple-puja orders. */
  async fakeCapture(userId: string, orderId: string) {
    if (!(this.provider instanceof FakePaymentProvider)) return null;
    const b = await this.repo.findBookingByOrderId(orderId);
    const record = b && b.userId === userId ? asSplit(b) : null;
    if (!b || !record) return null;
    const { payment } = this.provider.simulateCapture(orderId);
    const res = await this.split.finaliseCapture(
      this.store,
      record,
      payment,
      'verify',
      this.clock(),
    );
    return { owner: this.owner, outcome: res.outcome, reference: b.reference };
  }

  async handle(event: TempleOrderEvent): Promise<Result> {
    if (event.kind === 'payment') return this.payment(event);
    if (event.kind === 'transfer') return this.transfer(event);
    return { owned: false };
  }

  private async payment(e: TemplePaymentEvent): Promise<Result> {
    const b = await this.repo.findBookingByOrderId(e.orderId);
    const record = b ? asSplit(b) : null;
    if (!b || !record) return { owned: false };
    switch (e.event) {
      case 'authorized':
        return { owned: true, note: null };
      case 'failed': {
        const done = await this.repo.markPaymentFailed(b.id, {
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
          if (seen.status !== 'captured' || seen.orderId !== record.providerOrderId) {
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
          record,
          observed,
          'webhook',
          this.clock(),
        );
        this.logger.log(`webhook ${e.eventId}: temple booking ${b.reference} ${res.outcome}`);
        return { owned: true, note: res.outcome === 'conflict' ? 'capture_conflict' : null };
      }
    }
  }

  private async ownerOfTransfer(e: TemplePaymentTransferEvent): Promise<BookingRecord | null> {
    return (
      (await this.repo.findBookingByTransferId(e.transferId)) ??
      (e.reference?.startsWith(TEMPLE_BOOKING_PREFIX)
        ? await this.repo.findBookingByReference(e.reference)
        : null) ??
      (e.source ? await this.repo.findBookingByPaymentId(e.source) : null) ??
      (e.source ? await this.repo.findBookingByOrderId(e.source) : null)
    );
  }

  private async transfer(e: TemplePaymentTransferEvent): Promise<Result> {
    const b = await this.ownerOfTransfer(e);
    const record = b ? asSplit(b) : null;
    if (!b || !record) {
      // Ours by reference but unknown: acknowledge (retrying cannot create the row). Someone else's: not owned.
      return e.reference?.startsWith(TEMPLE_BOOKING_PREFIX)
        ? { owned: true, note: 'unknown_transfer' }
        : { owned: false };
    }
    if (e.recipient && e.recipient !== record.transferAccountId) {
      this.logger.error(
        `transfer ${e.transferId} recipient differs from ${b.reference}: not applied`,
      );
      return { owned: true, note: 'transfer_recipient_mismatch' };
    }
    const note = await this.split.applyTransferEvent(this.store, record, e);
    return { owned: true, note };
  }
}

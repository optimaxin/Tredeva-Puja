import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import { transferReversalFailed } from '../temples/errors.js';
import { ROUTE_PROVIDER, type RouteProvider } from '../temples/route/route-provider.js';
import { bookingNotCancellable, bookingNotRefundable, templeBookingNotFound } from './errors.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type AuditBuilder,
  type BookingRecord,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { toAdminBooking } from './temple-puja-view.js';

/** Audit summary: amounts, states and ids; never a name or contact. */
const bookingAudit = (b: BookingRecord | null) =>
  b && {
    reference: b.reference,
    status: b.status,
    pricePaise: b.pricePaise,
    commissionPaise: b.commissionPaise,
    transferPaise: b.transferPaise,
    transferStatus: b.transferStatus,
    transferReversedPaise: b.transferReversedPaise,
    refundedPaise: b.refundedPaise,
    refundReason: b.refundReason,
    refundError: b.refundError,
    cancelReason: b.cancelReason,
  };

const isReversalFailure = (err: unknown): boolean =>
  err instanceof HttpException &&
  (err.getResponse() as { code?: string }).code === 'TRANSFER_REVERSAL_FAILED';

const errorText = (err: unknown): string => {
  if (err instanceof HttpException) {
    const body = err.getResponse();
    const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const details = (o['details'] ?? {}) as Record<string, unknown>;
    return [o['code'], details['providerCode'], details['providerMessage']]
      .filter((x): x is string => typeof x === 'string' && x !== '')
      .join(': ')
      .slice(0, 300);
  }
  return err instanceof Error ? err.message.slice(0, 300) : 'unknown error';
};

/** A refund is possible for a confirmed booking, or for a captured payment whose seat was lost (`expired | cancelled`). */
const refundable = (b: BookingRecord): boolean =>
  b.providerPaymentId !== null &&
  b.capturedAt !== null &&
  (b.status === 'confirmed' || b.status === 'expired' || b.status === 'cancelled');

/**
 * Admin cancel and refund of temple puja bookings (decision 9: same reversal-then-refund order as chadawa, decision 8):
 *
 *   1. REVERSE the transfer at the temple's linked account (`RouteProvider.reverseTransfer`, idempotent) and record it;
 *   2. only then REFUND the payment to the devotee (`PaymentProvider.refund`, idempotent by booking id);
 *   3. mark the booking `refunded` (a confirmed seat is released in the same transaction).
 *
 * If step 1 fails the refund is NOT issued: the row says why (`refund_error`) and the admin sees 502
 * TRANSFER_REVERSAL_FAILED. If step 2 fails after step 1 the reversal stays recorded and a retry skips it. The whole price is
 * refunded, once (no partial refunds). `actor` is null for the system's late-capture refund (a seat that was lost).
 */
@Injectable()
export class TempleBookingRefundService {
  private readonly logger = new Logger('TempleBookingRefund');
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    @Inject(ROUTE_PROVIDER) private readonly route: RouteProvider,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private audit(m: AuditMeta, action: string): AuditBuilder<BookingRecord> {
    return (before, after) => ({
      action,
      targetType: 'temple_puja_booking',
      targetId: (after ?? before)?.id ?? '',
      requestId: m.requestId,
      ip: m.ip,
      before: bookingAudit(before),
      after: bookingAudit(after),
    });
  }

  /** Admin cancel of an UNPAID hold: the seat goes back. A confirmed booking is refunded instead. */
  async cancel(actor: AuthUser, id: string, reason: string, m: AuditMeta) {
    const b = await this.repo.findBooking(id);
    if (!b) throw templeBookingNotFound();
    const done = await this.repo.cancelHeld(
      id,
      reason,
      actor.id,
      this.audit(m, 'temple_booking.cancel'),
    );
    if (!done) throw bookingNotCancellable(b.status);
    return toAdminBooking(done, this.clock());
  }

  async refund(actor: AuthUser | null, id: string, reason: string, m: AuditMeta) {
    const b = await this.repo.findBooking(id);
    if (!b) throw templeBookingNotFound();
    if (b.status === 'refunded') return toAdminBooking(b, this.clock());
    if (!refundable(b)) throw bookingNotRefundable(b.status);
    const actorId = actor?.id ?? null;
    if (b.pricePaise !== b.transferPaise + b.commissionPaise)
      throw new Error('inconsistent amounts');

    // 1. reverse first
    let current = b;
    if (b.transferStatus !== 'reversed') current = await this.reverse(actorId, b, m);
    // 2. then refund the payment
    let refundId: string;
    try {
      const r = await this.payments.refund({
        paymentId: b.providerPaymentId!,
        amountPaise: b.pricePaise,
        idempotencyKey: `temple-booking-refund:${b.id}`,
        notes: { reference: b.reference },
      });
      refundId = r.refundId;
    } catch (err) {
      await this.repo.recordRefundFailure(
        b.id,
        `refund_failed: ${errorText(err)}`,
        actorId,
        this.audit(m, 'temple_booking.refund.failed'),
      );
      throw err;
    }
    // 3. record it (guarded; a concurrent identical request finds it done)
    const done = await this.repo.completeRefund(
      b.id,
      { providerRefundId: refundId, refundedPaise: b.pricePaise, reason, at: this.clock() },
      actorId,
      this.audit(m, 'temple_booking.refund'),
    );
    return toAdminBooking(done ?? (await this.repo.findBooking(b.id)) ?? current, this.clock());
  }

  /** Reverses the transfer and records it. A transfer that FAILED never left Trideva's balance: nothing to reverse. */
  private async reverse(
    actorId: string | null,
    b: BookingRecord,
    m: AuditMeta,
  ): Promise<BookingRecord> {
    const fail = async (reason: string): Promise<never> => {
      await this.repo.recordRefundFailure(
        b.id,
        `transfer_reversal_failed: ${reason}`,
        actorId,
        this.audit(m, 'temple_booking.refund.reversal_failed'),
      );
      throw transferReversalFailed(reason);
    };
    let transferId: string;
    let providerStatus: string;
    try {
      // Fresh from the provider: the local status may be stale, and the transfer id may not be known yet.
      const transfers = await this.route.fetchTransfers(b.providerPaymentId!);
      const mine = transfers.find(
        (t) => t.recipient === b.transferAccountId && t.amountPaise === b.transferPaise,
      );
      if (!mine) return await fail('transfer_not_found');
      transferId = mine.transferId;
      providerStatus = mine.status;
    } catch (err) {
      if (isReversalFailure(err)) throw err;
      return fail(errorText(err));
    }
    if (providerStatus === 'failed') {
      this.logger.warn(`transfer of ${b.reference} failed at the provider: no reversal needed`);
      await this.repo.applyTransfer(b.id, { transferId, status: 'failed' });
      return (await this.repo.findBooking(b.id)) ?? b;
    }
    try {
      const r = await this.route.reverseTransfer(
        transferId,
        b.transferPaise,
        `temple-booking-reversal:${b.id}`,
      );
      if (r.amountReversedPaise < b.transferPaise) return await fail('not_fully_reversed');
    } catch (err) {
      if (isReversalFailure(err)) throw err;
      return fail(errorText(err));
    }
    const saved = await this.repo.recordTransferReversed(
      b.id,
      b.transferPaise,
      actorId,
      this.audit(m, 'temple_booking.refund.reversal'),
    );
    return saved ?? b;
  }
}

import { MetricsService } from '../../../metrics/metrics.service.js';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../../common/crypto/pii-crypto.js';
import type { AuthUser } from '../../auth/auth.types.js';
import {
  USERS_REPOSITORY,
  type UsersRepository,
} from '../../users/repositories/users.repository.js';
import { BookingQuoteService } from '../booking-quote.service.js';
import { BookingTransitions } from '../booking-transitions.service.js';
import { BookingViewService, type BookingDetail } from '../booking-view.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import { quoteTimerAt } from '../constants.js';
import type { FakeCaptureBody, VerifyPaymentBody } from '../dto/schemas.js';
import {
  alreadyPaid,
  bookingNotFound,
  invalidTransition,
  paymentAmountMismatch,
  paymentNotFound,
  paymentProviderError,
  paymentSignatureInvalid,
  quoteExpired,
  slotUnavailable,
} from '../errors.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { BookingRecord, NewRefund, PaymentRecord } from '../repositories/records.js';
import { SlotAvailabilityService } from '../slots/slot-availability.service.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type ProviderPayment,
} from './payment-provider.js';

export interface PayOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: 'INR';
  bookingCode: string;
  prefill: { name: string | null; email: string | null; contact: string | null };
}

export type CaptureOutcome = 'confirmed' | 'already_applied' | 'refund_queued';

type ExtraCause = 'late_capture' | 'duplicate_payment' | 'slot_lost' | 'amount_mismatch';

const SYSTEM = { userId: null, role: 'system' } as const;
const PAID_STATUSES = [
  'confirmed',
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
  'completed',
  'reviewed',
  'refunded',
];

/**
 * Paying a booking: order creation (idempotent, one open order per booking) and `applyCaptured`, the single idempotent
 * place a captured payment turns into `confirmed` (decision 5: whoever arrives first wins, the rest are no-ops).
 * Slice 5a drives it with the fake provider; 5b adds Razorpay verify + webhook callers of the same method.
 */
@Injectable()
export class PaymentsService {
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly quotes: BookingQuoteService,
    private readonly transitions: BookingTransitions,
    private readonly slots: SlotAvailabilityService,
    private readonly view: BookingViewService,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
    @Optional() private readonly metrics?: MetricsService,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** True only for the dev fake provider: the route behind `POST /payments/fake/capture` answers 404 otherwise. */
  get fakeProvider(): FakePaymentProvider | null {
    return this.provider instanceof FakePaymentProvider ? this.provider : null;
  }

  private async prefill(user: AuthUser): Promise<PayOrder['prefill']> {
    const row = await this.users.findById(user.id);
    return {
      name: row?.displayName ?? null,
      email: this.crypto.decryptNullable(PII_FIELDS.userEmail, row?.emailEnc),
      contact: this.crypto.decryptNullable(PII_FIELDS.userPhone, row?.phoneEnc),
    };
  }

  /**
   * POST /bookings/:id/pay. Returns the same order on a retry. A quote older than its expiry is re-priced and refused
   * with 409 QUOTE_EXPIRED carrying the new quote (already stored on the booking), so the customer confirms the new price.
   */
  async createOrder(user: AuthUser, bookingId: string): Promise<PayOrder> {
    const booking = await this.repo.findOwned(user.id, bookingId);
    if (!booking) throw bookingNotFound();
    await this.quotes.assertConfigConfirmed();
    if (PAID_STATUSES.includes(booking.status)) throw alreadyPaid();
    if (booking.status !== 'payment_pending') {
      throw invalidTransition('pay', booking.status, 'illegal_status');
    }
    const now = this.clock();
    if (booking.quoteExpiresAt && booking.quoteExpiresAt <= now) {
      const { quote } = await this.quotes.rebuildFor(booking, now);
      const expiresAt = new Date(quote.expiresAt);
      await this.repo.repriceBooking(booking.id, quote, quote.configVersion, expiresAt);
      // The creation-time timer would fire (late) before the new expiry: give the new price its own timer, with the
      // same grace period (the handler also reschedules, this just makes it explicit and de-duplicated).
      await this.repo.enqueueOutbox([
        {
          topic: 'booking.expire-quote',
          payload: { bookingId: booking.id },
          dedupeKey: `expire-quote:${booking.id}:${expiresAt.toISOString()}`,
          availableAt: quoteTimerAt(expiresAt),
        },
      ]);
      throw quoteExpired(quote);
    }

    const open = await this.repo.findOpenPayment(booking.id);
    let payment = open && open.amountPaise === booking.totalPaise ? open : null;
    if (!payment) {
      const order = await this.provider.createOrder({
        receipt: booking.id,
        amountPaise: booking.totalPaise,
        currency: 'INR',
        notes: { bookingCode: booking.code },
      });
      payment = (
        await this.repo.createPayment({
          bookingId: booking.id,
          provider: this.provider.name,
          providerOrderId: order.orderId,
          amountPaise: order.amountPaise,
        })
      ).payment;
      this.metrics?.paymentAttempts.inc({ outcome: 'created' });
    }
    return {
      orderId: payment.providerOrderId,
      keyId: this.provider.keyId,
      amountPaise: payment.amountPaise,
      currency: 'INR',
      bookingCode: booking.code,
      prefill: await this.prefill(user),
    };
  }

  /**
   * A refund of the WHOLE payment for money that arrived but buys nothing (late capture, duplicate, lost slot, amount that
   * no longer matches the booking). These are not discretionary, so they never wait for approval. Executed by the
   * `refund.process` job.
   */
  private fullRefund(payment: PaymentRecord, cause: ExtraCause, key: string): NewRefund {
    return {
      paymentId: payment.id,
      bookingId: payment.bookingId,
      amountPaise: payment.amountPaise,
      reason: {
        late_capture: 'Paid after the booking closed',
        duplicate_payment: 'Duplicate payment',
        slot_lost: 'Slot no longer available',
        amount_mismatch: 'Paid amount does not match the booking total',
      }[cause],
      status: 'requested',
      policySnapshot: {
        amountPaise: payment.amountPaise,
        percentBps: 10_000,
        rule: cause,
        capturedPaise: payment.amountPaise,
        alreadyRefundedPaise: 0,
        requiresApproval: false,
        trigger: cause,
      },
      requestedBy: null,
      idempotencyKey: key,
    };
  }

  /**
   * Idempotent: marks the payment captured, then decides what that money does. Safe to call any number of times, from
   * the browser callback, the webhook or reconciliation, in any order. Exactly one payment can confirm a booking; every
   * other captured payment of it gets a full refund (no approval) and the outcome is `refund_queued`, which callers
   * treat as RESOLVED (never an error):
   * - booking `payment_pending`, amount equals the total: confirm (or, if the slot was lost while paying, cancel + refund,
   *   409 SLOT_UNAVAILABLE);
   * - booking `payment_pending`, amount differs from the total (the quote was re-priced while the customer was in
   *   checkout and they paid the old order): refund `mismatch:<paymentId>` + outbox alert `payment.amount-mismatch`;
   * - booking cancelled/failed and never confirmed: refund `late_capture:<paymentId>`;
   * - booking already confirmed (even if cancelled since) by ANOTHER payment: refund `duplicate:<paymentId>`.
   */
  async applyCaptured(
    paymentId: string,
    capture: Parameters<BookingsRepository['markPaymentCaptured']>[1],
  ): Promise<{ outcome: CaptureOutcome; booking: BookingRecord }> {
    const found = await this.repo.findPayment(paymentId);
    if (!found) throw paymentNotFound();
    const marked = await this.repo.markPaymentCaptured(paymentId, capture);
    if (!marked) throw invalidTransition('capture', found.status, 'payment_not_capturable');
    const payment = marked.payment;
    this.metrics?.paymentAttempts.inc({ outcome: 'captured' });
    const booking = await this.repo.findById(payment.bookingId);
    if (!booking) throw bookingNotFound();
    return booking.status === 'payment_pending'
      ? this.settlePending(payment, booking)
      : this.settleClosed(payment, booking);
  }

  private async settlePending(
    payment: PaymentRecord,
    booking: BookingRecord,
  ): Promise<{ outcome: CaptureOutcome; booking: BookingRecord }> {
    if (payment.amountPaise !== booking.totalPaise) {
      await this.repo.enqueueOutbox([
        {
          topic: 'payment.amount-mismatch',
          payload: {
            bookingId: booking.id,
            paymentId: payment.id,
            paid: payment.amountPaise,
            due: booking.totalPaise,
          },
          dedupeKey: `amount-mismatch:${payment.id}`,
        },
      ]);
      return this.refundExtra(payment, booking, 'amount_mismatch', `mismatch:${payment.id}`);
    }
    // Re-check capacity now that money has moved: the last pandit may have been taken meanwhile. The minimum lead time is
    // NOT re-applied: it was checked when the booking was made, and a customer who takes minutes to pay must not lose a
    // free slot because the clock moved.
    const verdict = await this.slots.verdict(
      await this.quotes.subjectFor(booking),
      booking.scheduledFor,
      { excludeBookingId: booking.id, holds: 'confirmed', ignoreLeadTime: true },
    );
    if (verdict !== 'available') {
      await this.transitions.apply(booking.id, 'slot_lost', SYSTEM, {
        idempotencyKey: `slot-lost:${payment.id}`,
        reason: 'SLOT_UNAVAILABLE',
        extra: { paymentId: payment.id },
        // The cancellation and the refund it owes commit together.
        afterApply: async (tx) => {
          await tx.insertRefund(this.fullRefund(payment, 'slot_lost', `slot_lost:${booking.id}`));
        },
      });
      throw slotUnavailable();
    }
    const done = await this.transitions.apply(booking.id, 'payment_captured', SYSTEM, {
      idempotencyKey: `payment-captured:${payment.id}`,
      extra: { paymentId: payment.id, method: payment.method },
    });
    return { outcome: done.replayed ? 'already_applied' : 'confirmed', booking: done.booking };
  }

  /**
   * The booking is not waiting for money (cancelled, failed, or already confirmed). A payment that is not the one that
   * confirmed it goes back in full. Decided from the booking's trail (which payment's `payment_captured` event confirmed
   * it), not from "did this call change a row", so a replay after a crash still finishes the job; the keys make it
   * idempotent. A booking that WAS confirmed by THIS payment and later cancelled already has its own refund (or a 0 %
   * policy): replaying its capture must not refund it again.
   */
  private async settleClosed(
    payment: PaymentRecord,
    booking: BookingRecord,
  ): Promise<{ outcome: CaptureOutcome; booking: BookingRecord }> {
    const closed = booking.status === 'cancelled' || booking.status === 'failed';
    if (closed && !booking.confirmedAt) {
      return this.refundExtra(payment, booking, 'late_capture', `late_capture:${payment.id}`);
    }
    const winner = await this.confirmingPaymentId(payment.bookingId);
    if (winner !== null && winner !== payment.id) {
      return this.refundExtra(payment, booking, 'duplicate_payment', `duplicate:${payment.id}`);
    }
    return { outcome: 'already_applied', booking };
  }

  private async refundExtra(
    payment: PaymentRecord,
    booking: BookingRecord,
    cause: ExtraCause,
    key: string,
  ): Promise<{ outcome: CaptureOutcome; booking: BookingRecord }> {
    if (!(await this.hasAnyRefund(booking.id, payment.id))) {
      await this.repo.createRefund(this.fullRefund(payment, cause, key));
    }
    return { outcome: 'refund_queued', booking };
  }

  /** The payment whose `payment_captured` event confirmed this booking (null when none did). */
  private async confirmingPaymentId(bookingId: string): Promise<string | null> {
    const events = await this.repo.listEvents(bookingId);
    const winner = events.find((e) => e.event === 'payment_captured')?.meta['paymentId'];
    return typeof winner === 'string' ? winner : null;
  }

  private async hasAnyRefund(bookingId: string, paymentId: string): Promise<boolean> {
    return (await this.repo.listRefunds(bookingId)).some((r) => r.paymentId === paymentId);
  }

  /**
   * Applies a capture that the PROVIDER reported (webhook, reconciliation or the verified checkout callback) to our
   * payment row. The amount the provider says it captured must equal the amount we asked for: otherwise nothing is
   * confirmed, the mismatch goes to the outbox for ops, and the caller sees 409 PAYMENT_AMOUNT_MISMATCH.
   */
  async applyProviderCapture(
    payment: PaymentRecord,
    observed: {
      paymentId: string;
      amountPaise: number;
      method: string | null;
      capturedAt: Date | null;
    },
    source: 'verify' | 'webhook' | 'reconcile',
  ): Promise<{ outcome: CaptureOutcome; booking: BookingRecord }> {
    if (observed.amountPaise !== payment.amountPaise) {
      await this.repo.enqueueOutbox([
        {
          topic: 'payment.amount-mismatch',
          payload: {
            bookingId: payment.bookingId,
            paymentId: payment.id,
            paid: observed.amountPaise,
            due: payment.amountPaise,
          },
          dedupeKey: `amount-mismatch:${payment.id}`,
        },
      ]);
      throw paymentAmountMismatch();
    }
    // Only minimal, non-sensitive facts are kept (no card, no contact details).
    return this.applyCaptured(payment.id, {
      providerPaymentId: observed.paymentId,
      method: observed.method,
      capturedAt: observed.capturedAt ?? this.clock(),
      raw: { provider: this.provider.name, source, method: observed.method },
    });
  }

  /**
   * POST /payments/verify: the browser says it paid. Never trusted: the checkout signature is verified, the order
   * must belong to this customer's booking, and the payment is fetched from the provider to confirm status and
   * amount. This is an early, optimistic confirmation; the webhook (or reconciliation) finalises, and both go
   * through the same idempotent `applyCaptured`.
   */
  async verify(user: AuthUser, body: VerifyPaymentBody): Promise<BookingDetail> {
    const ok = this.provider.verifySignature({
      orderId: body.razorpayOrderId,
      paymentId: body.razorpayPaymentId,
      signature: body.razorpaySignature,
    });
    if (!ok) throw paymentSignatureInvalid();
    const booking = await this.repo.findOwned(user.id, body.bookingId);
    if (!booking) throw bookingNotFound();
    const payment = await this.repo.findPaymentByOrderId(body.razorpayOrderId);
    if (!payment || payment.bookingId !== booking.id) throw paymentNotFound();
    if (payment.status === 'captured' && payment.providerPaymentId === body.razorpayPaymentId) {
      return this.view.detail(booking);
    }
    const seen = await this.provider.fetchPayment(body.razorpayPaymentId);
    if (seen.orderId !== payment.providerOrderId) {
      throw paymentProviderError('ORDER_MISMATCH', 'payment belongs to another order');
    }
    return this.view.detail(await this.settleVerified(payment, seen, booking));
  }

  private async settleVerified(
    payment: PaymentRecord,
    seen: ProviderPayment,
    booking: BookingRecord,
  ): Promise<BookingRecord> {
    if (seen.status === 'captured') {
      return (await this.applyProviderCapture(payment, seen, 'verify')).booking;
    }
    if (seen.status === 'authorized') {
      await this.repo.markPaymentAuthorized(payment.id, {
        providerPaymentId: seen.paymentId,
        method: seen.method,
      });
    }
    // authorized/created/failed: nothing to confirm yet. The webhook finalises (or the customer retries).
    return (await this.repo.findById(booking.id)) ?? booking;
  }

  /**
   * DEV ONLY (fake provider): plays the customer completing checkout for the booking's open order, then applies
   * the capture exactly like the webhook will in 5b.
   */
  async fakeCapture(
    user: AuthUser,
    body: FakeCaptureBody,
  ): Promise<{ outcome: CaptureOutcome; booking: BookingDetail }> {
    const fake = this.fakeProvider;
    if (!fake) throw bookingNotFound();
    const payment = body.orderId
      ? await this.repo.findPaymentByOrderId(body.orderId)
      : await this.repo.findOpenPayment(body.bookingId!);
    const booking = payment ? await this.repo.findOwned(user.id, payment.bookingId) : null;
    if (!payment || !booking) throw bookingNotFound();
    const { payment: paid } = fake.simulateCapture(payment.providerOrderId);
    const applied = await this.applyCaptured(payment.id, {
      providerPaymentId: paid.paymentId,
      method: paid.method,
      capturedAt: paid.capturedAt ?? this.clock(),
      raw: { provider: 'fake' },
    });
    return { outcome: applied.outcome, booking: await this.view.detail(applied.booking) };
  }
}

import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { BookingTransitions } from '../modules/bookings/booking-transitions.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../modules/bookings/clock.js';
import {
  QUOTE_EXPIRY_GRACE_MINUTES,
  QUOTE_EXPIRY_HARD_CAP_MINUTES,
  quoteTimerAt,
} from '../modules/bookings/constants.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
} from '../modules/bookings/payments/payment-provider.js';
import type { BookingRecord } from '../modules/bookings/repositories/records.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../modules/bookings/repositories/bookings.repository.js';
import { OUTBOX_TOPIC } from './outbox-topics.js';

const SYSTEM = { userId: null, role: 'system' } as const;

/** Handlers of the two timer jobs the outbox turns into queue jobs. Both are idempotent. */
@Injectable()
export class BookingExpiryHandlers {
  private readonly logger = new Logger('BookingExpiry');
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    private readonly transitions: BookingTransitions,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /**
   * `booking.expire-quote`: the quote's 15 minutes are up and the booking was never paid -> `failed` (state machine
   * event `quote_expired`). The timer is set `QUOTE_EXPIRY_GRACE_MINUTES` after the user-facing expiry so a customer who
   * is mid-payment is not failed and then refunded:
   * - before `quoteExpiresAt + grace` (a re-priced quote has a later expiry): schedule the new time and stop;
   * - a payment is in flight (order `authorized`, or the gateway reports its payment authorized/captured): do not fail
   *   the booking, look again in a grace period, until the hard cap (`QUOTE_EXPIRY_HARD_CAP_MINUTES` after expiry);
   * - otherwise fail it. A capture arriving even later is not lost: `applyCaptured` queues the full refund.
   */
  async expireQuote(bookingId: string): Promise<void> {
    const booking = await this.repo.findById(bookingId);
    if (!booking || booking.status !== 'payment_pending') return;
    const now = this.clock();
    const expiresAt = booking.quoteExpiresAt;
    if (expiresAt && quoteTimerAt(expiresAt) > now) {
      await this.schedule(
        bookingId,
        `expire-quote:${bookingId}:${expiresAt.toISOString()}`,
        quoteTimerAt(expiresAt),
      );
      return;
    }
    if (expiresAt && now.getTime() < expiresAt.getTime() + QUOTE_EXPIRY_HARD_CAP_MINUTES * 60_000) {
      if (await this.paymentInFlight(booking)) {
        const next = new Date(now.getTime() + QUOTE_EXPIRY_GRACE_MINUTES * 60_000);
        this.logger.log(
          `booking ${bookingId}: payment in flight at quote expiry, checking again at ${next.toISOString()}`,
        );
        await this.schedule(
          bookingId,
          `expire-quote:${bookingId}:recheck:${next.toISOString()}`,
          next,
        );
        return;
      }
    }
    try {
      await this.transitions.apply(bookingId, 'quote_expired', SYSTEM, {
        idempotencyKey: `quote-expired:${bookingId}`,
        reason: 'QUOTE_EXPIRED',
        sideEffects: () => [
          {
            topic: OUTBOX_TOPIC.expireOrder,
            payload: { bookingId },
            dedupeKey: `expire-order:${bookingId}`,
          },
        ],
      });
    } catch (err) {
      // Paid or cancelled between our read and the row lock: nothing to expire.
      if (err instanceof HttpException && err.getStatus() === 409) return;
      throw err;
    }
  }

  private schedule(bookingId: string, dedupeKey: string, availableAt: Date): Promise<void> {
    return this.repo.enqueueOutbox([
      { topic: OUTBOX_TOPIC.expireQuote, payload: { bookingId }, dedupeKey, availableAt },
    ]);
  }

  /** An order the customer has authorized, or whose payment the gateway says is authorized/captured. */
  private async paymentInFlight(booking: BookingRecord): Promise<boolean> {
    const open = await this.repo.findOpenPayment(booking.id);
    if (!open) return false;
    if (open.status === 'authorized') return true;
    if (!open.providerPaymentId) return false;
    // Unknown to the gateway means "not in flight"; any other error is treated as in flight (look again later).
    try {
      const seen = await this.provider.fetchPayment(open.providerPaymentId);
      return seen.status === 'authorized' || seen.status === 'captured';
    } catch (err) {
      return !(err instanceof HttpException && err.getStatus() === 404);
    }
  }

  /**
   * `payment.expire-order`: closes the booking's open order row (status `failed`, code ORDER_EXPIRED) once the booking
   * is no longer payable. The order at Razorpay is left to lapse; a late capture of it is still applied (and refunded).
   */
  async expireOrder(bookingId: string): Promise<void> {
    const booking = await this.repo.findById(bookingId);
    if (!booking || booking.status === 'payment_pending') return;
    const open = await this.repo.findOpenPayment(bookingId);
    if (!open) return;
    await this.repo.markPaymentFailed(open.id, {
      providerPaymentId: null,
      method: open.method,
      code: 'ORDER_EXPIRED',
      reason: `booking is ${booking.status}`,
    });
    this.logger.log(`closed open order ${open.providerOrderId} of booking ${bookingId}`);
  }
}

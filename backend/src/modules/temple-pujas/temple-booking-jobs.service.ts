import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import {
  HOLD_EXPIRY_GRACE_SECONDS,
  RECONCILE_MIN_AGE_MINUTES,
  RECONCILE_WINDOW_HOURS,
  TRANSFER_DRIFT_HOURS,
} from './constants.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { TempleBookingPaymentStore, asSplit } from './temple-booking-payment.store.js';
import { TempleBookingRefundService } from './temple-booking-refund.service.js';

export interface TemplePujaReconciliationResult {
  checked: number;
  /** Captured at the provider but not applied locally: applied (the one safe auto-fix). */
  applied: number;
  /** Holds whose release job was lost: released. */
  holdsReleased: number;
  /** Captured payments whose seat was lost: the late refund was queued again. */
  refundsRequeued: number;
  /** Confirmed, transfer still not `processed` 48 h after capture: reported, never auto-fixed. */
  transferDrift: { reference: string; transferStatus: string }[];
  errors: number;
}

const SYSTEM_META = { requestId: null, ip: null };

/**
 * The queue jobs of slice 7b (the outbox topics become jobs of the same name). All are idempotent: the queue delivers at
 * least once.
 */
@Injectable()
export class TempleBookingJobs {
  private readonly logger = new Logger('TempleBookingJobs');
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    private readonly split: SplitPaymentService,
    private readonly store: TempleBookingPaymentStore,
    private readonly refunds: TempleBookingRefundService,
    private readonly notifications: NotificationsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /**
   * `temple-booking.expire-hold`: the 15 minutes are up and the booking was never paid -> `expired`, the seat goes back (one
   * guarded update + one seat update in one transaction). Before the deadline (clock skew, a re-scheduled hold): look again
   * later. A capture that arrives AFTER the release is not lost: it takes a seat again if one is free, otherwise the late
   * refund is queued (see `TemplePujasRepository.markCaptured`).
   */
  async expireHold(bookingId: string): Promise<void> {
    const b = await this.repo.findBooking(bookingId);
    if (!b || b.status !== 'held') return;
    const now = this.clock();
    if (b.holdExpiresAt && b.holdExpiresAt > now) {
      const at = new Date(b.holdExpiresAt.getTime() + HOLD_EXPIRY_GRACE_SECONDS * 1000);
      await this.repo.enqueueOutbox([
        {
          topic: OUTBOX_TOPIC.templeBookingExpireHold,
          payload: { bookingId },
          dedupeKey: `temple-booking-expire:${bookingId}:${at.toISOString()}`,
          availableAt: at,
        },
      ]);
      return;
    }
    await this.repo.expireHold(bookingId, now);
  }

  /** `temple-booking.confirmed`: the confirmation message (in-app + e-mail through `notify()`). Never carries the stream link. */
  async confirmed(bookingId: string): Promise<void> {
    const b = await this.repo.findBooking(bookingId);
    if (!b || b.status !== 'confirmed') return;
    await this.notifications.notify(
      b.userId,
      'temple_booking_confirmed',
      {
        bookingId: b.id,
        reference: b.reference,
        templeNameEn: b.templeName,
        templeNameHi: b.templeNameHi ?? b.templeName,
        pujaNameEn: b.pujaName,
        pujaNameHi: b.pujaNameHi ?? b.pujaName,
        startsAt: b.slotStartsAt.toISOString(),
        viewingMode: b.viewingMode,
      },
      { dedupeKey: `temple-booking-confirmed:${b.id}` },
    );
  }

  /**
   * `temple-booking.transfer-sync`: after a capture, learn the Route transfer's id and status from the provider. Throws
   * while the provider does not show it yet (Razorpay creates it asynchronously), so the job retries with its backoff.
   */
  async transferSync(bookingId: string): Promise<void> {
    const b = await this.repo.findBooking(bookingId);
    const record = b ? asSplit(b) : null;
    if (!b || !record || b.status !== 'confirmed') return;
    if (b.transferStatus === 'processed' || b.transferStatus === 'reversed') return;
    const synced = await this.split.syncTransfer(this.store, record);
    if (!synced) throw new Error(`transfer of ${b.reference} is not visible at the provider yet`);
  }

  /**
   * `temple-booking.late-refund`: a payment was captured for a booking whose hold had expired (or was cancelled) and no seat
   * is left: reverse the transfer, then refund. A failure throws so the job retries; the row says why.
   */
  async lateRefund(bookingId: string): Promise<void> {
    const b = await this.repo.findBooking(bookingId);
    if (!b || b.status === 'refunded' || b.capturedAt === null) return;
    if (b.status !== 'expired' && b.status !== 'cancelled') return;
    await this.refunds.refund(null, bookingId, 'seat_unavailable_after_payment', SYSTEM_META);
  }

  /**
   * The hourly pass (decision 12): captures the webhook missed are APPLIED (idempotent), lost hold-expiry jobs are made good,
   * late refunds that never ran are queued again, and transfers not `processed` 48 h after capture are looked up again and
   * then REPORTED.
   */
  async reconcile(): Promise<TemplePujaReconciliationResult> {
    const now = this.clock();
    const r: TemplePujaReconciliationResult = {
      checked: 0,
      applied: 0,
      holdsReleased: 0,
      refundsRequeued: 0,
      transferDrift: [],
      errors: 0,
    };
    await this.captures(now, r);
    for (const b of await this.repo.listExpiredHolds(new Date(now.getTime() - 5 * 60_000), 200)) {
      if (await this.repo.expireHold(b.id, now)) r.holdsReleased++;
    }
    const bucket = Math.floor(now.getTime() / 3_600_000);
    for (const b of await this.repo.listOrphanCaptures(100)) {
      await this.repo.enqueueOutbox([
        {
          topic: OUTBOX_TOPIC.templeBookingLateRefund,
          payload: { bookingId: b.id },
          dedupeKey: `temple-booking-late-refund-sweep:${b.id}:${bucket}`,
        },
      ]);
      r.refundsRequeued++;
    }
    await this.transfers(now, r);
    if (r.errors > 0 || r.transferDrift.length > 0) {
      Sentry.captureMessage('temple puja reconciliation found problems', {
        level: 'error',
        extra: { errors: r.errors, transferDrift: r.transferDrift },
      });
    }
    this.logger.log(
      `temple puja reconciliation: checked ${r.checked}, applied ${r.applied}, holds released ${r.holdsReleased}, refunds requeued ${r.refundsRequeued}, drift ${r.transferDrift.length}, errors ${r.errors}`,
    );
    return r;
  }

  private async captures(now: Date, r: TemplePujaReconciliationResult): Promise<void> {
    const from = new Date(now.getTime() - RECONCILE_WINDOW_HOURS * 3_600_000);
    const to = new Date(now.getTime() - RECONCILE_MIN_AGE_MINUTES * 60_000);
    let payments;
    try {
      payments = await this.provider.listPayments({ from, to });
    } catch (err) {
      r.errors++;
      this.logger.error(
        `listing provider payments failed: ${err instanceof Error ? err.message : 'error'}`,
      );
      return;
    }
    for (const p of payments) {
      if (!p.orderId) continue;
      const b = await this.repo.findBookingByOrderId(p.orderId);
      const record = b ? asSplit(b) : null;
      if (!b || !record) continue;
      r.checked++;
      if (p.status !== 'captured' || b.capturedAt !== null) continue;
      try {
        await this.split.finaliseCapture(this.store, record, p, 'reconcile', now);
        r.applied++;
      } catch (err) {
        r.errors++;
        this.logger.error(
          `reconcile capture of ${b.reference} failed: ${err instanceof Error ? err.message : 'error'}`,
        );
      }
    }
  }

  private async transfers(now: Date, r: TemplePujaReconciliationResult): Promise<void> {
    const before = new Date(now.getTime() - TRANSFER_DRIFT_HOURS * 3_600_000);
    for (const b of await this.repo.listOpenTransfers(before, 200)) {
      const record = asSplit(b);
      if (!record) continue;
      try {
        const synced = await this.split.syncTransfer(this.store, record);
        const status = synced?.record.transferStatus ?? b.transferStatus;
        if (status !== 'processed' && status !== 'reversed') {
          r.transferDrift.push({ reference: b.reference, transferStatus: status });
        }
      } catch (err) {
        r.errors++;
        this.logger.error(
          `transfer sync of ${b.reference} failed: ${err instanceof Error ? err.message : 'error'}`,
        );
        r.transferDrift.push({ reference: b.reference, transferStatus: b.transferStatus });
      }
    }
  }
}

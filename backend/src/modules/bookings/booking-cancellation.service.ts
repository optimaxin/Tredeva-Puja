import { HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import type { ActorRole } from '../../db/schema/bookings.js';
import { BookingTransitions, type Actor, type ApplyMeta } from './booking-transitions.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from './clock.js';
import { bookingNotFound, notCancellable, refundExceedsCaptured } from './errors.js';
import { computeRefund, type RefundPreview } from './refund-rules.js';
import {
  BOOKINGS_REPOSITORY,
  RefundCapError,
  type BookingsRepository,
} from './repositories/bookings.repository.js';
import type { BookingRecord, PaymentSummary } from './repositories/records.js';
import { isCancellable } from './state-machine.js';

export interface CancelContext {
  idempotencyKey?: string;
  requestId?: string | null;
  audit?: ApplyMeta['audit'];
  auditActorId?: string;
}

/**
 * Cancellation for customers and admins. A cancel is a state change + event + (when money is owed back) the `refunds`
 * row, all in ONE transaction. The amount is the policy decision at that moment, stored with its snapshot and never
 * recomputed. Above the policy threshold the refund waits in `pending_approval`; otherwise it is `requested` and the
 * `refund.process` outbox row makes a worker call the gateway (the request itself never does).
 */
@Injectable()
export class BookingCancellationService {
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    private readonly transitions: BookingTransitions,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** What a cancel would refund right now (money captured so far x the active policy), without doing it. */
  async preview(booking: BookingRecord): Promise<RefundPreview> {
    const [money, policy] = await Promise.all([
      this.repo.paymentSummary(booking.id),
      this.repo.getActiveRefundPolicy(),
    ]);
    return computeRefund(
      {
        status: booking.status,
        scheduledFor: booking.scheduledFor,
        now: this.clock(),
        capturedPaise: money.capturedPaise,
        refundedPaise: money.refundedPaise,
      },
      policy.data,
      policy.version,
    );
  }

  async cancel(
    bookingId: string,
    role: Extract<ActorRole, 'customer' | 'admin'>,
    userId: string,
    reason: string,
    ctx: CancelContext = {},
  ): Promise<{ booking: BookingRecord; refundPreview: RefundPreview }> {
    const current = await this.repo.findById(bookingId);
    if (!current) throw bookingNotFound();
    if (!isCancellable(current.status)) throw notCancellable(current.status);

    const policy = await this.repo.getActiveRefundPolicy();
    const now = this.clock();
    const actor: Actor = { userId, role };
    let preview: RefundPreview | null = null;
    // The money is read INSIDE the booking lock (`prepare`): a capture that committed after the request started (the
    // booking then confirmed) must be refunded, not read as 0 and kept.
    let money: PaymentSummary = { paymentId: null, capturedPaise: 0, refundedPaise: 0 };
    let readInLock = false;
    // Computed from the row AS LOCKED, so the preview matches the status the cancel really applied to.
    const previewFor = (before: BookingRecord): RefundPreview =>
      (preview ??= computeRefund(
        {
          status: before.status,
          scheduledFor: before.scheduledFor,
          now,
          capturedPaise: money.capturedPaise,
          refundedPaise: money.refundedPaise,
        },
        policy.data,
        policy.version,
      ));

    let result;
    try {
      result = await this.transitions.apply(bookingId, 'cancel', actor, {
        reason,
        cancelledBy: role,
        idempotencyKey: ctx.idempotencyKey,
        requestId: ctx.requestId,
        prepare: async (tx) => {
          money = await tx.paymentSummary();
          readInLock = true;
        },
        audit: ctx.audit,
        auditActorId: ctx.auditActorId,
        extra: (before) => ({ refundPreview: { ...previewFor(before) } }),
        afterApply: async (tx, before, _after, event) => {
          const p = previewFor(before);
          if (p.amountPaise <= 0 || !money.paymentId) return;
          await tx.insertRefund({
            paymentId: money.paymentId,
            bookingId,
            amountPaise: p.amountPaise,
            reason: `Cancelled by ${role}: ${reason}`.slice(0, 300),
            status: p.requiresApproval ? 'pending_approval' : 'requested',
            policySnapshot: { ...p, trigger: 'cancel', cancelledBy: role, cancelEventId: event.id },
            requestedBy: userId,
            idempotencyKey: `cancel:${bookingId}`,
          });
        },
      });
    } catch (err) {
      if (err instanceof RefundCapError) throw refundExceedsCaptured();
      // The status moved under us between the check and the lock (e.g. the puja started).
      if (
        err instanceof HttpException &&
        (err.getResponse() as { code?: string }).code === 'INVALID_TRANSITION'
      ) {
        throw notCancellable(current.status);
      }
      throw err;
    }
    // A replayed cancel (same idempotency key) never entered the lock body: show the current money instead.
    if (!readInLock) money = await this.repo.paymentSummary(bookingId);
    return { booking: result.booking, refundPreview: previewFor(current) };
  }
}

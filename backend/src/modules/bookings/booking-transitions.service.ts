import { Inject, Injectable, Optional } from '@nestjs/common';
import type { ActorRole, BookingStatus, CancelledBy } from '../../db/schema/bookings.js';
import { BOOKING_CLOCK, systemClock, type Clock } from './clock.js';
import { invalidTransition } from './errors.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
  type BookingTx,
} from './repositories/bookings.repository.js';
import type {
  BookingEventRecord,
  BookingPatch,
  BookingRecord,
  OutboxDraft,
  TxAudit,
} from './repositories/records.js';
import { OUTBOX_TOPICS, planTransition, type BookingEvent } from './state-machine.js';
import { TransitionObservers } from './transition-observers.js';

export interface Actor {
  userId: string | null;
  role: ActorRole;
}

export interface ApplyMeta {
  reason?: string | null;
  /** Re-applying an event with the same key is a no-op that returns the current booking. */
  idempotencyKey?: string;
  requestId?: string | null;
  /** Required by `assign_pandit`. */
  panditId?: string;
  cancelledBy?: CancelledBy;
  /**
   * Runs inside the transaction right after the row lock and the transition check, before anything is written: reads that
   * must see the state AS LOCKED (e.g. the money held, which a concurrent capture may have changed a moment ago).
   */
  prepare?: (tx: BookingTx, before: BookingRecord) => Promise<void>;
  /** Extra facts stored in the event's `meta` (never PII); a function sees the booking as locked. */
  extra?: Record<string, unknown> | ((before: BookingRecord) => Record<string, unknown>);
  /** Outbox rows computed from the booking AS LOCKED (before the change), written in the same transaction. */
  sideEffects?: (before: BookingRecord) => OutboxDraft[];
  /**
   * Runs inside the same transaction, after the status change and the event (e.g. inserts the refund the cancellation
   * owes). Anything it throws rolls the whole transition back.
   */
  afterApply?: (
    tx: BookingTx,
    before: BookingRecord,
    after: BookingRecord,
    event: BookingEventRecord,
  ) => Promise<void>;
  /** Admin audit row written in the same transaction. */
  audit?: (before: BookingRecord, after: BookingRecord) => TxAudit;
  /** Who the audit row is attributed to (defaults to the actor). */
  auditActorId?: string;
}

export interface TransitionResult {
  booking: BookingRecord;
  from: BookingStatus;
  /** True when the idempotency key had already been applied (nothing changed). */
  replayed: boolean;
}

const CANCELLED_BY: Partial<Record<ActorRole, CancelledBy>> = {
  customer: 'customer',
  admin: 'admin',
  system: 'system',
};

/**
 * THE only writer of `bookings.status` (docs/PHASE5_CONTRACT.md, decision 4). Each call, in one transaction:
 * lock the row `for update`, check the transition against the pure table (state-machine.ts), update status +
 * timestamps, append a `booking_events` row and enqueue side effects through the outbox.
 */
@Injectable()
export class BookingTransitions {
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
    @Optional() private readonly observers?: TransitionObservers,
  ) {
    this.clock = clock ?? systemClock;
  }

  async apply(
    bookingId: string,
    event: BookingEvent,
    actor: Actor,
    meta: ApplyMeta = {},
  ): Promise<TransitionResult> {
    const result = await this.applyLocked(bookingId, event, actor, meta);
    if (!result.replayed && this.observers) {
      this.observers.publish({
        bookingId,
        event,
        from: result.from,
        to: result.booking.status,
        actor,
        before: result.before,
        after: result.booking,
        at: this.clock(),
      });
    }
    return { booking: result.booking, from: result.from, replayed: result.replayed };
  }

  private applyLocked(
    bookingId: string,
    event: BookingEvent,
    actor: Actor,
    meta: ApplyMeta,
  ): Promise<TransitionResult & { before: BookingRecord }> {
    return this.repo.withBookingLock(bookingId, async (tx) => {
      const before = tx.booking;
      if (meta.idempotencyKey && (await tx.findEventByKey(meta.idempotencyKey))) {
        return { booking: before, from: before.status, replayed: true, before };
      }
      const plan = planTransition(before.status, event, actor.role);
      if (!plan.ok) throw invalidTransition(event, before.status, plan.reason);

      await meta.prepare?.(tx, before);
      const now = this.clock();
      const patch: BookingPatch = { status: plan.to };
      const fx = plan.effects;
      if (fx.stampConfirmedAt) patch.confirmedAt = now;
      if (fx.stampCompletedAt) patch.completedAt = now;
      if (fx.stampCancelledAt) {
        patch.cancelledAt = now;
        patch.cancelledBy = meta.cancelledBy ?? CANCELLED_BY[actor.role] ?? 'system';
        patch.cancelReason = meta.reason ?? null;
      }
      if (fx.clearQuoteExpiry) patch.quoteExpiresAt = null;
      if (fx.setPandit) {
        if (!meta.panditId) throw new Error(`${event} needs meta.panditId`);
        patch.panditId = meta.panditId;
      }
      if (fx.clearPandit) patch.panditId = null;

      const after = await tx.update(patch);
      const recorded = await tx.insertEvent({
        fromStatus: before.status,
        toStatus: plan.to,
        event,
        actorUserId: actor.userId,
        actorRole: actor.role,
        reason: meta.reason ?? null,
        meta: {
          ...(typeof meta.extra === 'function' ? meta.extra(before) : meta.extra),
          ...(meta.panditId ? { panditId: meta.panditId } : {}),
          ...(before.panditId && fx.clearPandit ? { panditId: before.panditId } : {}),
        },
        idempotencyKey: meta.idempotencyKey ?? null,
        requestId: meta.requestId ?? null,
      });

      const drafts: OutboxDraft[] = (OUTBOX_TOPICS[event] ?? []).map((topic) => ({
        topic,
        payload: { bookingId, event, from: before.status, to: plan.to },
        dedupeKey: `${topic}:${bookingId}:${recorded.id}`,
      }));
      drafts.push(...(meta.sideEffects?.(before) ?? []));
      if (drafts.length > 0) await tx.enqueue(drafts);
      if (meta.afterApply) await meta.afterApply(tx, before, after, recorded);
      const auditor = meta.auditActorId ?? actor.userId;
      if (meta.audit && auditor) await tx.audit(auditor, meta.audit(before, after));
      return { booking: after, from: before.status, replayed: false, before };
    });
  }
}

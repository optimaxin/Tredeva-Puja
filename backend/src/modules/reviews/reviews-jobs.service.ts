import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { BOOKINGS_REPOSITORY, type BookingsRepository } from '../bookings/repositories/bookings.repository.js';
import type { TransitionNotice } from '../bookings/transition-observers.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  RECONCILE_BATCH,
  RECONCILE_LOOKBACK_MS,
  REVIEW_CALL_DUE_MS,
  REVIEW_REMINDER_AFTER_MS,
  REVIEW_REQUEST_AFTER_MS,
  REVIEW_WINDOW_MS,
} from './constants.js';
import { REVIEWS_REPOSITORY, type OutboxDraft, type ReviewsRepository } from './reviews.repository.js';

export interface ReviewReconcileResult {
  callsCreated: number;
  requestsQueued: number;
}

/**
 * Jobs of slice 9a (docs/PHASE9_CONTRACT.md, decisions 2 and 4). Everything is idempotent (the queue delivers at least once):
 *   observer on `complete`   creates the review call (due completed_at + 24 h) and writes the two DELAYED outbox rows
 *   review.request           T+2 h: `review_request` notification if the booking is still unreviewed
 *   review.reminder          T+3 days: the one reminder, same guard
 *   reviews.reconcile        hourly: any completed booking without a call gets one; request rows lost before commit are re-written
 *                            (the outbox dedupe key makes a repeat a no-op)
 */
@Injectable()
export class ReviewsJobs {
  private readonly logger = new Logger('ReviewsJobs');
  private readonly clock: Clock;

  constructor(
    @Inject(REVIEWS_REPOSITORY) private readonly repo: ReviewsRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(NotificationsService) private readonly notifications: Pick<NotificationsService, 'notify'>,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Post-commit observer of the booking state machine. Best effort: the reconcile pass is the durable path. */
  async onTransition(n: TransitionNotice): Promise<void> {
    if (n.event !== 'complete' || !n.after.panditId) return;
    await this.schedule({
      bookingId: n.bookingId,
      customerId: n.after.customerId,
      panditId: n.after.panditId,
      completedAt: n.after.completedAt ?? n.at,
    });
  }

  private drafts(bookingId: string, completedAt: Date): OutboxDraft[] {
    return [
      {
        topic: OUTBOX_TOPIC.reviewRequest,
        payload: { bookingId },
        dedupeKey: `review-request:${bookingId}`,
        availableAt: new Date(completedAt.getTime() + REVIEW_REQUEST_AFTER_MS),
      },
      {
        topic: OUTBOX_TOPIC.reviewReminder,
        payload: { bookingId },
        dedupeKey: `review-reminder:${bookingId}`,
        availableAt: new Date(completedAt.getTime() + REVIEW_REMINDER_AFTER_MS),
      },
    ];
  }

  async schedule(b: { bookingId: string; customerId: string; panditId: string; completedAt: Date }): Promise<boolean> {
    const { created } = await this.repo.ensureCall({
      bookingId: b.bookingId,
      customerId: b.customerId,
      panditId: b.panditId,
      dueBy: new Date(b.completedAt.getTime() + REVIEW_CALL_DUE_MS),
    });
    await this.repo.enqueueOutbox(this.drafts(b.bookingId, b.completedAt));
    return created;
  }

  /** `review.request` / `review.reminder`. Skips a booking that is no longer waiting for a review or whose window closed. */
  async send(bookingId: string, kind: 'request' | 'reminder'): Promise<boolean> {
    const b = await this.bookings.findById(bookingId);
    if (!b || b.status !== 'completed' || !b.completedAt) return false;
    if (this.clock().getTime() > b.completedAt.getTime() + REVIEW_WINDOW_MS) return false;
    if (await this.repo.findReviewByBooking(bookingId)) return false;
    const id = await this.notifications.notify(
      b.customerId,
      kind === 'request' ? 'review_request' : 'review_reminder',
      { bookingId: b.id, code: b.code },
      { dedupeKey: `review-${kind}:${bookingId}` },
    );
    return id !== null;
  }

  async reconcile(): Promise<ReviewReconcileResult> {
    const since = new Date(this.clock().getTime() - RECONCILE_LOOKBACK_MS);
    const r: ReviewReconcileResult = { callsCreated: 0, requestsQueued: 0 };
    for (const b of await this.repo.listCompletedWithoutCall(since, RECONCILE_BATCH)) {
      if (await this.schedule(b)) r.callsCreated++;
    }
    for (const b of await this.repo.listAwaitingReview(since, RECONCILE_BATCH)) {
      await this.repo.enqueueOutbox(this.drafts(b.bookingId, b.completedAt));
      r.requestsQueued++;
    }
    this.logger.log(`reviews reconcile: ${r.callsCreated} calls created, ${r.requestsQueued} request rows checked`);
    return r;
  }
}

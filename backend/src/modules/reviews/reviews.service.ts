import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingTransitions } from '../bookings/booking-transitions.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { bookingNotFound } from '../bookings/errors.js';
import { BOOKINGS_REPOSITORY, type BookingsRepository } from '../bookings/repositories/bookings.repository.js';
import { LOYALTY_PORT, type LoyaltyPort } from '../rewards/loyalty.port.js';
import { REVIEW_TAGS, REVIEW_WINDOW_MS } from './constants.js';
import type { CreateReviewBody, PublicReviewsQuery } from './dto/schemas.js';
import {
  reviewExists,
  reviewNotAllowed,
  reviewNotFound,
  reviewWindowClosed,
} from './errors.js';
import { firstName, toReviewView, toStatsView } from './review-views.js';
import { REVIEWS_REPOSITORY, type ReviewsRepository } from './reviews.repository.js';

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** The customer and public sides of slice 9a: write / read a review, the tag catalogue, a pandit's published reviews. */
@Injectable()
export class ReviewsService {
  private readonly logger = new Logger('ReviewsService');
  private readonly clock: Clock;

  constructor(
    @Inject(REVIEWS_REPOSITORY) private readonly repo: ReviewsRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    private readonly transitions: BookingTransitions,
    @Optional() @Inject(LOYALTY_PORT) private readonly loyalty?: LoyaltyPort,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  tags() {
    return { items: REVIEW_TAGS.map((t) => ({ ...t })) };
  }

  /** Owner-only: someone else's booking is a 404, like everywhere else. */
  private async ownBooking(user: AuthUser, bookingId: string) {
    const b = await this.bookings.findById(bookingId);
    if (!b || b.customerId !== user.id) throw bookingNotFound();
    return b;
  }

  async get(user: AuthUser, bookingId: string) {
    await this.ownBooking(user, bookingId);
    const r = await this.repo.findReviewByBooking(bookingId);
    if (!r) throw reviewNotFound();
    return toReviewView(r);
  }

  async create(user: AuthUser, bookingId: string, body: CreateReviewBody) {
    const b = await this.ownBooking(user, bookingId);
    const existing = await this.repo.findReviewByBooking(bookingId);
    if (existing) {
      await this.healTransition(user, b.id, b.status);
      throw reviewExists();
    }
    if (b.status !== 'completed' || !b.panditId || !b.completedAt) throw reviewNotAllowed(b.status);
    const closesAt = new Date(b.completedAt.getTime() + REVIEW_WINDOW_MS);
    if (this.clock().getTime() > closesAt.getTime()) throw reviewWindowClosed(closesAt);

    const tags = [...new Set(body.tags)];
    const res = await this.repo.insertReview({
      bookingId,
      customerId: user.id,
      panditId: b.panditId,
      rating: body.rating,
      tags,
      text: body.text ?? null,
    });
    if (!res.ok) throw reviewExists();
    // The review is stored; now the booking moves completed -> reviewed through the one writer of booking status. A failure here
    // is healed by the customer's next call (see healTransition) and never loses the review.
    await this.healTransition(user, bookingId, 'completed');
    await this.credit(res.review.id, user.id);
    return toReviewView(res.review);
  }

  private async healTransition(user: AuthUser, bookingId: string, status: string): Promise<void> {
    if (status !== 'completed') return;
    try {
      await this.transitions.apply(bookingId, 'review', { userId: user.id, role: 'customer' }, { idempotencyKey: `review:${bookingId}` });
    } catch (e) {
      this.logger.warn(`booking ${bookingId} could not move to reviewed: ${(e as Error).message}`);
    }
  }

  /**
   * Loyalty credit for a published review (decision 3). Points come from the active `reviews_config`; absence of the loyalty
   * port means points are disabled. A hidden review is not clawed back. Failures are logged: the credit is idempotent, so
   * nothing is lost that an admin cannot add by hand, and the review itself must not fail.
   */
  private async credit(reviewId: string, userId: string): Promise<void> {
    if (!this.loyalty) return;
    try {
      const { creditPoints } = await this.repo.getConfig();
      if (creditPoints <= 0) return;
      await this.loyalty.credit({
        userId,
        points: creditPoints,
        reason: 'review',
        refType: 'review',
        refId: reviewId,
      });
    } catch (e) {
      this.logger.warn(`loyalty credit for review ${reviewId} failed: ${(e as Error).message}`);
    }
  }

  /** `GET /pandits/:id/reviews`: published reviews, customer first name only, plus the aggregate. */
  async publicList(panditId: string, q: PublicReviewsQuery) {
    const page = parsePageQuery<{ at: string; id: string }>(q, { validate: isCursor, defaultLimit: 20, maxLimit: 50 });
    const [rows, stats] = await Promise.all([
      this.repo.listPublishedForPandit(panditId, page.after, page.fetchLimit),
      this.repo.getStats(panditId),
    ]);
    const built = buildPage(rows, page.limit, (r) => ({ at: r.review.createdAt.toISOString(), id: r.review.id }));
    return {
      stats: toStatsView(stats),
      items: built.items.map((r) => ({
        id: r.review.id,
        rating: r.review.rating,
        tags: r.review.tags,
        text: r.review.text,
        customerFirstName: firstName(r.customerName),
        createdAt: r.review.createdAt.toISOString(),
      })),
      nextCursor: built.nextCursor,
    };
  }
}

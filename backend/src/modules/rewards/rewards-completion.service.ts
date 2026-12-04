import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { TransitionNotice } from '../bookings/transition-observers.js';
import { LoyaltyService } from './loyalty.service.js';
import { MilestonesService } from './milestones.service.js';
import { ReferralService } from './referral.service.js';
import { pointsForTaxable } from './rewards.logic.js';
import { RECONCILE_BATCH, RECONCILE_LOOKBACK_MS } from './constants.js';
import {
  REWARDS_REPOSITORY,
  type CompletedBookingRef,
  type RewardsRepository,
} from './repositories/rewards.repository.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';

/**
 * What a completed booking triggers: loyalty points for the customer, the referral reward, the pandit's milestone tiers.
 * The post-commit observer is the fast path (best effort); `reconcile()` (the nightly job) is the durable backstop. Every
 * step is idempotent, so running both is safe. One failing step never blocks the others.
 */
@Injectable()
export class RewardsCompletionService {
  private readonly logger = new Logger('RewardsCompletion');
  private readonly clock: Clock;

  constructor(
    @Inject(REWARDS_REPOSITORY) private readonly repo: RewardsRepository,
    private readonly loyalty: LoyaltyService,
    private readonly milestones: MilestonesService,
    private readonly referrals: ReferralService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** TransitionObserver: only `-> completed` matters. */
  async onTransition(n: TransitionNotice): Promise<void> {
    if (n.to !== 'completed') return;
    await this.onCompleted({
      bookingId: n.bookingId,
      customerId: n.after.customerId,
      panditId: n.after.panditId,
      taxablePaise: n.after.quote.taxablePaise,
      completedAt: n.after.completedAt ?? n.at,
    });
  }

  async onCompleted(b: CompletedBookingRef): Promise<void> {
    await this.step('loyalty', () => this.earn(b));
    await this.step('referral', () => this.referrals.onBookingCompleted(b));
    if (b.panditId) {
      const panditId = b.panditId;
      await this.step('milestones', () => this.milestones.award(panditId));
    }
  }

  /** 1 point per `paisePerPoint` of the taxable (pre-GST) amount, floored. Idempotent on the booking id. */
  async earn(b: CompletedBookingRef): Promise<boolean> {
    const { paisePerPoint } = await this.loyalty.config();
    const points = pointsForTaxable(b.taxablePaise, paisePerPoint);
    if (points <= 0) return false;
    const r = await this.loyalty.credit({
      userId: b.customerId,
      points,
      reason: 'booking_completed',
      refType: 'booking',
      refId: b.bookingId,
    });
    return r.applied;
  }

  private async step(name: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.logger.warn(
        `rewards ${name} failed (the nightly reconcile retries): ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** The nightly job `rewards.reconcile`. */
  async reconcile() {
    const since = new Date(this.clock().getTime() - RECONCILE_LOOKBACK_MS);
    let earned = 0;
    for (const b of await this.repo.listCompletedSince(since, RECONCILE_BATCH)) {
      try {
        if (await this.earn(b)) earned++;
      } catch (e) {
        this.logger.warn(`loyalty reconcile failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const referralsRewarded = await this.referrals.reconcile();
    const milestones = await this.milestones.reconcile();
    return { loyaltyCredited: earned, referralsRewarded, ...milestones };
  }
}

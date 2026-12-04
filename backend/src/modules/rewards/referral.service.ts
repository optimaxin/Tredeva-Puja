import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import {
  referralAlreadyApplied,
  referralCodeInvalid,
  referralNotEligible,
  referralSelf,
  referralWindowClosed,
} from './errors.js';
import { LoyaltyService } from './loyalty.service.js';
import { generateReferralCode, REFERRAL_CODE_RE } from './rewards.logic.js';
import {
  REWARDS_REPOSITORY,
  type CompletedBookingRef,
  type ReferralRecord,
  type RewardsRepository,
} from './repositories/rewards.repository.js';

/**
 * Referrals. Abuse rules, all enforced here and again by the database where a constraint can:
 * self-referral (also a CHECK), one referral per referee (UNIQUE), only before the referee's first booking, never the same
 * verified phone, never the reverse of an existing referral, and the reward needs a COMPLETED booking with a real amount.
 */
@Injectable()
export class ReferralService {
  private readonly logger = new Logger('Referrals');
  private readonly clock: Clock;

  constructor(
    @Inject(REWARDS_REPOSITORY) private readonly repo: RewardsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    private readonly loyalty: LoyaltyService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** `GET /me/referral`: the code is issued on first call. */
  async me(userId: string) {
    const code = await this.repo.getOrCreateCode(userId, generateReferralCode);
    const [stats, cfg, applied] = await Promise.all([
      this.repo.referralStats(userId),
      this.loyalty.config(),
      this.repo.findReferralByReferee(userId),
    ]);
    return {
      code,
      shareText: `Book trusted, verified pandits for your puja on Tredeva. Use my code ${code} on your first booking and we both earn ${cfg.referralPoints} points.`,
      rewardPoints: cfg.referralPoints,
      stats,
      // Whether THIS user already used somebody's code (never who).
      referredByMe: applied !== null,
    };
  }

  /** `POST /me/referral/apply`. */
  async apply(userId: string, rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    if (!REFERRAL_CODE_RE.test(code)) throw referralCodeInvalid();
    const referrerId = await this.repo.findCodeOwner(code);
    if (!referrerId) throw referralCodeInvalid();
    if (referrerId === userId) throw referralSelf();
    if (await this.repo.findReferralByReferee(userId)) throw referralAlreadyApplied();
    if (await this.repo.userHasBooking(userId)) throw referralWindowClosed();

    const [me, referrer] = await Promise.all([
      this.users.findById(userId),
      this.users.findById(referrerId),
    ]);
    if (!me || !referrer) throw referralCodeInvalid();
    // The same verified phone on two accounts is one person.
    if (me.phoneHash && referrer.phoneHash && me.phoneHash === referrer.phoneHash)
      throw referralNotEligible();
    // A -> B and B -> A would let two accounts pay each other.
    const reverse = await this.repo.findReferralByReferee(referrerId);
    if (reverse && reverse.referrerId === userId) throw referralNotEligible();

    const created = await this.repo.insertReferral({
      referrerId,
      refereeId: userId,
      code,
      appliedAt: this.clock(),
    });
    if (!created) throw referralAlreadyApplied(); // lost a race with another apply
    return {
      status: 'pending' as const,
      rewardPoints: (await this.loyalty.config()).referralPoints,
    };
  }

  /** The referee's first booking completed: both sides are credited through the ledger (idempotent), then the row flips. */
  async reward(referral: ReferralRecord, booking: CompletedBookingRef): Promise<boolean> {
    if (referral.status === 'rewarded') return false;
    if (booking.customerId !== referral.refereeId || booking.taxablePaise <= 0) return false;
    const { referralPoints } = await this.loyalty.config();
    if (referralPoints > 0) {
      await this.loyalty.credit({
        userId: referral.referrerId,
        points: referralPoints,
        reason: 'referral_referrer',
        refType: 'referral',
        refId: referral.id,
      });
      await this.loyalty.credit({
        userId: referral.refereeId,
        points: referralPoints,
        reason: 'referral_referee',
        refType: 'referral',
        refId: referral.id,
      });
    }
    return this.repo.markReferralRewarded(referral.id, booking.bookingId, this.clock());
  }

  async onBookingCompleted(booking: CompletedBookingRef): Promise<boolean> {
    const referral = await this.repo.findReferralByReferee(booking.customerId);
    if (!referral || referral.status !== 'pending') return false;
    return this.reward(referral, booking);
  }

  /** Backstop: pending referrals whose referee already has a completed booking. */
  async reconcile(limit = 500): Promise<number> {
    let n = 0;
    for (const { referral, booking } of await this.repo.pendingReferralsWithCompletedBooking(
      limit,
    )) {
      try {
        if (await this.reward(referral, booking)) n++;
      } catch (e) {
        this.logger.warn(
          `referral reconcile failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    return n;
  }
}

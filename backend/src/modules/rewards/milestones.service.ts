import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { BONUS_PORT, type BonusPort } from '../payouts/payout-ports.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { reachedTiers, tierProgress } from './rewards.logic.js';
import { panditProfileNotFound } from './errors.js';
import {
  REWARDS_REPOSITORY,
  type MilestoneRecord,
  type RewardsRepository,
  type TierRecord,
} from './repositories/rewards.repository.js';

const tierView = (t: TierRecord) => ({
  id: t.id,
  threshold: t.threshold,
  nameEn: t.nameEn,
  nameHi: t.nameHi,
  bonusPaise: t.bonusPaise,
  perksEn: t.perksEn,
  perksHi: t.perksHi,
});

/**
 * Pandit milestone tiers (lifetime completed bookings). Display and bonus only: dispatch ranking is NOT touched.
 * Awarding is idempotent (unique pandit+tier): the booking-completed observer and the nightly reconcile can both run it.
 */
@Injectable()
export class MilestonesService {
  private readonly logger = new Logger('Milestones');
  private readonly clock: Clock;

  constructor(
    @Inject(REWARDS_REPOSITORY) private readonly repo: RewardsRepository,
    private readonly notifications: NotificationsService,
    // Absent until the payouts slice is wired in: a bonus then stays `pending` and the reconcile credits it later.
    @Optional() @Inject(BONUS_PORT) private readonly bonus?: BonusPort,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Awards every active tier the pandit's lifetime count has reached and that is not yet recorded. Returns the new ones. */
  async award(panditId: string): Promise<MilestoneRecord[]> {
    const tiers = await this.repo.listTiers({ activeOnly: true });
    if (tiers.length === 0) return [];
    const count = await this.repo.countCompletedForPandit(panditId);
    const created: MilestoneRecord[] = [];
    for (const tier of reachedTiers(count, tiers)) {
      const m = await this.repo.insertMilestone({
        panditId,
        tierId: tier.id,
        threshold: tier.threshold,
        bonusPaise: tier.bonusPaise,
        bonusStatus: tier.bonusPaise > 0 ? 'pending' : 'none',
        achievedAt: this.clock(),
      });
      if (!m) continue; // already awarded: never twice
      created.push(m);
      await this.notifyAchieved(panditId, tier, m);
    }
    // Bonuses of new milestones, and any earlier one that could not be credited yet.
    await this.settleBonuses();
    return created;
  }

  private async notifyAchieved(
    panditId: string,
    tier: TierRecord,
    m: MilestoneRecord,
  ): Promise<void> {
    try {
      const userId = await this.repo.panditUserId(panditId);
      if (!userId) return;
      await this.notifications.notify(
        userId,
        'pandit_milestone',
        {
          tierNameEn: tier.nameEn,
          tierNameHi: tier.nameHi,
          threshold: tier.threshold,
          bonusPaise: m.bonusPaise,
        },
        { dedupeKey: `milestone:${m.id}` },
      );
    } catch (e) {
      this.logger.warn(
        `milestone notification failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Credits pending bonuses through BONUS_PORT (idempotent there on refType+refId). Returns how many were credited. */
  async settleBonuses(limit = 200): Promise<number> {
    if (!this.bonus) return 0;
    let credited = 0;
    for (const m of await this.repo.listPendingBonusMilestones(limit)) {
      try {
        await this.bonus.creditBonus({
          panditId: m.panditId,
          amountPaise: m.bonusPaise,
          refType: 'milestone',
          refId: m.id,
        });
        await this.repo.setMilestoneBonusStatus(m.id, 'credited');
        credited++;
      } catch (e) {
        this.logger.warn(
          `milestone bonus ${m.id} not credited: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    return credited;
  }

  /** The nightly backstop: every pandit past the lowest active threshold gets any missing tier. */
  async reconcile(): Promise<{ pandits: number; awarded: number; bonusesCredited: number }> {
    const tiers = await this.repo.listTiers({ activeOnly: true });
    if (tiers.length === 0) return { pandits: 0, awarded: 0, bonusesCredited: 0 };
    const min = Math.min(...tiers.map((t) => t.threshold));
    // Earlier bonuses first (counted here); bonuses of tiers awarded below settle inside `award`.
    const bonusesCredited = await this.settleBonuses();
    let awarded = 0;
    const candidates = await this.repo.panditsWithCompletedAtLeast(min);
    for (const c of candidates) {
      try {
        awarded += (await this.award(c.panditId)).length;
      } catch (e) {
        this.logger.warn(
          `milestone reconcile failed for a pandit: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    return { pandits: candidates.length, awarded, bonusesCredited };
  }

  /** `GET /pandit/rewards`. */
  async viewFor(userId: string) {
    const panditId = await this.repo.panditProfileIdForUser(userId);
    if (!panditId) throw panditProfileNotFound();
    const [tiers, count, achieved] = await Promise.all([
      this.repo.listTiers({ activeOnly: true }),
      this.repo.countCompletedForPandit(panditId),
      this.repo.listMilestones(panditId),
    ]);
    const p = tierProgress(count, tiers);
    const byTier = new Map(tiers.map((t) => [t.id, t]));
    return {
      completedBookings: count,
      currentTier: p.current ? tierView(p.current) : null,
      nextTier: p.next ? tierView(p.next) : null,
      remainingToNext: p.remaining,
      progressPercent: p.percent,
      achieved: achieved.flatMap((m) => {
        const t = byTier.get(m.tierId);
        return t
          ? [
              {
                ...tierView(t),
                threshold: m.threshold,
                achievedAt: m.achievedAt.toISOString(),
                bonusPaise: m.bonusPaise,
                bonusStatus: m.bonusStatus,
              },
            ]
          : [];
      }),
      tiers: tiers.map(tierView),
    };
  }
}

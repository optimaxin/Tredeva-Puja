import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNotNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { bookings } from '../../../db/schema/bookings.js';
import { panditProfiles } from '../../../db/schema/pandits.js';
import {
  loyaltyConfig,
  loyaltyLedger,
  panditMilestones,
  referralCodes,
  referrals,
  rewardTiers,
  type LoyaltyConfigRow,
  type LoyaltyLedgerRow,
  type MilestoneBonusStatus,
  type PanditMilestoneRow,
  type ReferralRow,
  type RewardTierRow,
} from '../../../db/schema/rewards.js';
import { users } from '../../../db/schema/users.js';
import { redactPii } from '../../admin/pii-mask.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
import type {
  CompletedBookingRef,
  CursorPage,
  LedgerEntry,
  LoyaltyConfigRecord,
  MilestoneRecord,
  NewLedgerEntry,
  ReferralRecord,
  RewardsAudit,
  RewardsRepository,
  TierPatch,
  TierRecord,
  TimeIdCursor,
} from '../repositories/rewards.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const COMPLETED = ['completed', 'reviewed'] as const;

const toTier = (r: RewardTierRow): TierRecord => ({
  id: r.id,
  threshold: r.threshold,
  nameEn: r.nameEn,
  nameHi: r.nameHi,
  bonusPaise: r.bonusPaise,
  perksEn: r.perksEn,
  perksHi: r.perksHi,
  isActive: r.isActive,
});
const toMilestone = (r: PanditMilestoneRow): MilestoneRecord => ({
  id: r.id,
  panditId: r.panditId,
  tierId: r.tierId,
  threshold: r.threshold,
  bonusPaise: r.bonusPaise,
  bonusStatus: r.bonusStatus,
  achievedAt: r.achievedAt,
});
const toConfig = (r: LoyaltyConfigRow): LoyaltyConfigRecord => ({ ...r });
const toLedger = (r: LoyaltyLedgerRow): LedgerEntry => ({ ...r });
const toReferral = (r: ReferralRow): ReferralRecord => ({ ...r });

/** The quote jsonb carries `taxablePaise` (pre-GST); a malformed one counts as 0 points rather than failing a reconcile. */
const taxableOf = (quote: unknown): number => {
  const v = (quote as { taxablePaise?: unknown } | null)?.taxablePaise;
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
};

@Injectable()
export class DrizzleRewardsRepository implements RewardsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Pick<Tx, 'insert'>, a: RewardsAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: a.actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  private toCompleted(r: {
    id: string;
    customerId: string;
    panditId: string | null;
    quote: unknown;
    completedAt: Date | null;
    updatedAt?: Date;
  }): CompletedBookingRef {
    return {
      bookingId: r.id,
      customerId: r.customerId,
      panditId: r.panditId,
      taxablePaise: taxableOf(r.quote),
      completedAt: r.completedAt ?? r.updatedAt ?? new Date(0),
    };
  }

  // ----------------------------------------------------------------------------- tiers / milestones
  async listTiers(opts?: { activeOnly?: boolean }): Promise<TierRecord[]> {
    const rows = await this.db
      .select()
      .from(rewardTiers)
      .where(opts?.activeOnly ? eq(rewardTiers.isActive, true) : undefined)
      .orderBy(asc(rewardTiers.threshold));
    return rows.map(toTier);
  }

  async findTier(id: string): Promise<TierRecord | null> {
    const [r] = await this.db.select().from(rewardTiers).where(eq(rewardTiers.id, id)).limit(1);
    return r ? toTier(r) : null;
  }

  async updateTierAudited(id: string, patch: TierPatch, audit: RewardsAudit) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(rewardTiers)
          .where(eq(rewardTiers.id, id))
          .for('update');
        if (!before) return null;
        const [after] = await tx
          .update(rewardTiers)
          .set(patch)
          .where(eq(rewardTiers.id, id))
          .returning();
        if (!after) return null;
        await this.insertAudit(tx, { ...audit, before: toTier(before), after: toTier(after) });
        return toTier(after);
      });
    } catch (e) {
      if (uniqueViolationConstraint(e) === 'reward_tiers_threshold_key')
        return 'threshold_taken' as const;
      throw e;
    }
  }

  async countCompletedForPandit(panditId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: count() })
      .from(bookings)
      .where(and(eq(bookings.panditId, panditId), inArray(bookings.status, [...COMPLETED])));
    return Number(r?.n ?? 0);
  }

  async panditsWithCompletedAtLeast(min: number) {
    const rows = await this.db
      .select({ panditId: bookings.panditId, n: count() })
      .from(bookings)
      .where(and(isNotNull(bookings.panditId), inArray(bookings.status, [...COMPLETED])))
      .groupBy(bookings.panditId)
      .having(sql`count(*) >= ${min}`);
    return rows.flatMap((r) => (r.panditId ? [{ panditId: r.panditId, count: Number(r.n) }] : []));
  }

  async listMilestones(panditId: string) {
    const rows = await this.db
      .select()
      .from(panditMilestones)
      .where(eq(panditMilestones.panditId, panditId))
      .orderBy(asc(panditMilestones.threshold));
    return rows.map(toMilestone);
  }

  async insertMilestone(m: Omit<MilestoneRecord, 'id'>) {
    const [r] = await this.db
      .insert(panditMilestones)
      .values(m)
      .onConflictDoNothing({ target: [panditMilestones.panditId, panditMilestones.tierId] })
      .returning();
    return r ? toMilestone(r) : null;
  }

  async setMilestoneBonusStatus(id: string, status: MilestoneBonusStatus) {
    await this.db
      .update(panditMilestones)
      .set({ bonusStatus: status })
      .where(eq(panditMilestones.id, id));
  }

  async listPendingBonusMilestones(limit: number) {
    const rows = await this.db
      .select()
      .from(panditMilestones)
      .where(eq(panditMilestones.bonusStatus, 'pending'))
      .orderBy(asc(panditMilestones.achievedAt))
      .limit(limit);
    return rows.map(toMilestone);
  }

  async panditUserId(panditId: string) {
    const [r] = await this.db
      .select({ userId: panditProfiles.userId })
      .from(panditProfiles)
      .where(eq(panditProfiles.id, panditId))
      .limit(1);
    return r?.userId ?? null;
  }

  async panditProfileIdForUser(userId: string) {
    const [r] = await this.db
      .select({ id: panditProfiles.id })
      .from(panditProfiles)
      .where(eq(panditProfiles.userId, userId))
      .limit(1);
    return r?.id ?? null;
  }

  // ----------------------------------------------------------------------------- loyalty
  async activeLoyaltyConfig() {
    const [r] = await this.db
      .select()
      .from(loyaltyConfig)
      .where(eq(loyaltyConfig.isActive, true))
      .limit(1);
    return r ? toConfig(r) : null;
  }

  async listLoyaltyConfigs() {
    const rows = await this.db.select().from(loyaltyConfig).orderBy(desc(loyaltyConfig.version));
    return rows.map(toConfig);
  }

  async createLoyaltyConfigAudited(
    input: { paisePerPoint: number; referralPoints: number; createdBy: string },
    audit: RewardsAudit,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(loyaltyConfig)
        .where(eq(loyaltyConfig.isActive, true))
        .for('update');
      await tx
        .update(loyaltyConfig)
        .set({ isActive: false })
        .where(eq(loyaltyConfig.isActive, true));
      const [row] = await tx
        .insert(loyaltyConfig)
        .values({ ...input, isActive: true, isPlaceholder: false })
        .returning();
      if (!row) throw new Error('loyalty_config insert returned no row');
      await this.insertAudit(tx, {
        ...audit,
        before: before ? toConfig(before) : null,
        after: toConfig(row),
      });
      return toConfig(row);
    });
  }

  async insertLedger(entry: NewLedgerEntry) {
    const rows = await this.db
      .insert(loyaltyLedger)
      .values(entry)
      .onConflictDoNothing({
        target: [loyaltyLedger.reason, loyaltyLedger.refType, loyaltyLedger.refId],
      })
      .returning({ id: loyaltyLedger.id });
    return rows.length > 0;
  }

  async insertLedgerAudited(entry: NewLedgerEntry, audit: RewardsAudit) {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .insert(loyaltyLedger)
        .values(entry)
        .onConflictDoNothing({
          target: [loyaltyLedger.reason, loyaltyLedger.refType, loyaltyLedger.refId],
        })
        .returning({ id: loyaltyLedger.id });
      if (rows.length === 0) return false;
      await this.insertAudit(tx, audit);
      return true;
    });
  }

  async balance(userId: string) {
    const [r] = await this.db
      .select({ s: sql<string>`coalesce(sum(${loyaltyLedger.points}), 0)` })
      .from(loyaltyLedger)
      .where(eq(loyaltyLedger.userId, userId));
    return Number(r?.s ?? 0);
  }

  async listLedger(userId: string, page: CursorPage<TimeIdCursor>) {
    const rows = await this.db
      .select()
      .from(loyaltyLedger)
      .where(
        and(
          eq(loyaltyLedger.userId, userId),
          this.beforeCursor(loyaltyLedger.createdAt, loyaltyLedger.id, page.after),
        ),
      )
      .orderBy(desc(loyaltyLedger.createdAt), desc(loyaltyLedger.id))
      .limit(page.limit);
    return rows.map(toLedger);
  }

  private beforeCursor(
    at: Parameters<typeof lt>[0],
    id: Parameters<typeof lt>[0],
    after?: TimeIdCursor,
  ): SQL | undefined {
    if (!after) return undefined;
    // The cursor carries the timestamp at ms precision: compare on the truncated column so no row is skipped or repeated.
    const ts = sql`date_trunc('milliseconds', ${at})`;
    const cut = new Date(after.at);
    return or(sql`${ts} < ${cut}`, and(sql`${ts} = ${cut}`, lt(id, after.id)));
  }

  async userExists(userId: string) {
    const [r] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return !!r;
  }

  // ----------------------------------------------------------------------------- referrals
  async getOrCreateCode(userId: string, generate: () => string) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const [have] = await this.db
        .select()
        .from(referralCodes)
        .where(eq(referralCodes.userId, userId))
        .limit(1);
      if (have) return have.code;
      try {
        await this.db
          .insert(referralCodes)
          .values({ userId, code: generate() })
          .onConflictDoNothing({ target: referralCodes.userId });
      } catch (e) {
        // A code collision with another user: draw again.
        if (uniqueViolationConstraint(e) === 'referral_codes_code_key') continue;
        throw e;
      }
    }
    throw new Error('could not issue a referral code');
  }

  async findCodeOwner(code: string) {
    const [r] = await this.db
      .select()
      .from(referralCodes)
      .where(eq(referralCodes.code, code))
      .limit(1);
    return r?.userId ?? null;
  }

  async findReferralByReferee(refereeId: string) {
    const [r] = await this.db
      .select()
      .from(referrals)
      .where(eq(referrals.refereeId, refereeId))
      .limit(1);
    return r ? toReferral(r) : null;
  }

  async insertReferral(r: {
    referrerId: string;
    refereeId: string;
    code: string;
    appliedAt: Date;
  }) {
    const [row] = await this.db
      .insert(referrals)
      .values(r)
      .onConflictDoNothing({ target: referrals.refereeId })
      .returning();
    return row ? toReferral(row) : null;
  }

  async markReferralRewarded(id: string, bookingId: string, at: Date) {
    const rows = await this.db
      .update(referrals)
      .set({ status: 'rewarded', rewardedAt: at, rewardedBookingId: bookingId })
      .where(and(eq(referrals.id, id), eq(referrals.status, 'pending')))
      .returning({ id: referrals.id });
    return rows.length > 0;
  }

  async referralStats(referrerId: string) {
    const [r] = await this.db
      .select({
        total: count(),
        rewarded: sql<string>`count(*) filter (where ${referrals.status} = 'rewarded')`,
      })
      .from(referrals)
      .where(eq(referrals.referrerId, referrerId));
    const [p] = await this.db
      .select({ s: sql<string>`coalesce(sum(${loyaltyLedger.points}), 0)` })
      .from(loyaltyLedger)
      .where(
        and(eq(loyaltyLedger.userId, referrerId), eq(loyaltyLedger.reason, 'referral_referrer')),
      );
    return {
      total: Number(r?.total ?? 0),
      rewarded: Number(r?.rewarded ?? 0),
      pointsEarned: Number(p?.s ?? 0),
    };
  }

  async listReferrals(
    q: { status?: 'pending' | 'rewarded'; userId?: string } & CursorPage<TimeIdCursor>,
  ) {
    const rows = await this.db
      .select()
      .from(referrals)
      .where(
        and(
          q.status ? eq(referrals.status, q.status) : undefined,
          q.userId
            ? or(eq(referrals.referrerId, q.userId), eq(referrals.refereeId, q.userId))
            : undefined,
          this.beforeCursor(referrals.appliedAt, referrals.id, q.after),
        ),
      )
      .orderBy(desc(referrals.appliedAt), desc(referrals.id))
      .limit(q.limit);
    return rows.map(toReferral);
  }

  async userHasBooking(userId: string) {
    const [r] = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(eq(bookings.customerId, userId))
      .limit(1);
    return !!r;
  }

  async firstCompletedBookingOf(userId: string) {
    const [r] = await this.db
      .select()
      .from(bookings)
      .where(and(eq(bookings.customerId, userId), inArray(bookings.status, [...COMPLETED])))
      .orderBy(asc(bookings.completedAt), asc(bookings.id))
      .limit(1);
    return r ? this.toCompleted(r) : null;
  }

  async pendingReferralsWithCompletedBooking(limit: number) {
    const pending = await this.db
      .select()
      .from(referrals)
      .where(
        and(
          eq(referrals.status, 'pending'),
          // Only referees that have a completed booking, so the page is never filled with ones still waiting.
          sql`exists (select 1 from bookings b where b.customer_id = ${referrals.refereeId} and b.status in ('completed', 'reviewed'))`,
        ),
      )
      .orderBy(asc(referrals.appliedAt))
      .limit(limit);
    const out: Array<{ referral: ReferralRecord; booking: CompletedBookingRef }> = [];
    for (const r of pending) {
      const booking = await this.firstCompletedBookingOf(r.refereeId);
      if (booking) out.push({ referral: toReferral(r), booking });
    }
    return out;
  }

  // ----------------------------------------------------------------------------- reconcile feeds
  async listCompletedSince(since: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(bookings)
      .where(
        and(inArray(bookings.status, [...COMPLETED]), sql`${bookings.completedAt} >= ${since}`),
      )
      .orderBy(asc(bookings.completedAt), asc(bookings.id))
      .limit(limit);
    return rows.map((r) => this.toCompleted(r));
  }
}

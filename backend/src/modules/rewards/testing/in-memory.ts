/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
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
import type { MilestoneBonusStatus, ReferralStatus } from '../../../db/schema/rewards.js';

const newestFirst =
  <T extends { id: string }>(at: (r: T) => Date) =>
  (a: T, b: T) =>
    at(b).getTime() - at(a).getTime() || b.id.localeCompare(a.id);
const beforeCursor = (at: Date, id: string, after?: TimeIdCursor) =>
  !after || at.toISOString() < after.at || (at.toISOString() === after.at && id < after.id);

const SEED_TIERS: Array<[number, string, string]> = [
  [25, 'Bronze', 'ब्रॉन्ज़'],
  [100, 'Silver', 'सिल्वर'],
  [250, 'Gold', 'गोल्ड'],
  [500, 'Platinum', 'प्लैटिनम'],
];

/** In-memory rewards store for unit and e2e tests (the Drizzle repository mirrors it, the migration seeds the same tiers/config). */
export class InMemoryRewardsRepository implements RewardsRepository {
  now: () => Date = () => new Date();
  readonly tiers = new Map<string, TierRecord>();
  readonly milestones: MilestoneRecord[] = [];
  readonly configs: LoyaltyConfigRecord[] = [];
  /** Append-only: nothing here ever updates or deletes an entry. */
  readonly ledger: LedgerEntry[] = [];
  readonly codes = new Map<string, string>();
  readonly referrals: ReferralRecord[] = [];
  readonly audits: RewardsAudit[] = [];
  /** Test feeds standing in for the bookings table. */
  readonly completed: CompletedBookingRef[] = [];
  readonly bookingOwners = new Set<string>();
  readonly panditUsers = new Map<string, string>();
  readonly users = new Set<string>();
  private nextVersion = 2;

  constructor() {
    for (const [threshold, nameEn, nameHi] of SEED_TIERS) {
      const id = randomUUID();
      this.tiers.set(id, {
        id,
        threshold,
        nameEn,
        nameHi,
        bonusPaise: 0,
        perksEn: '',
        perksHi: '',
        isActive: true,
      });
    }
    this.configs.push({
      version: 1,
      paisePerPoint: 1000,
      referralPoints: 200,
      isActive: true,
      isPlaceholder: true,
      createdBy: null,
      createdAt: new Date(),
    });
  }

  // ----- test helpers
  seedPandit(panditId: string, userId: string): void {
    this.panditUsers.set(panditId, userId);
    this.users.add(userId);
  }
  seedCompleted(b: Partial<CompletedBookingRef> & { customerId: string }): CompletedBookingRef {
    const rec: CompletedBookingRef = {
      bookingId: randomUUID(),
      panditId: null,
      taxablePaise: 100_000,
      completedAt: this.now(),
      ...b,
    };
    this.completed.push(rec);
    this.bookingOwners.add(rec.customerId);
    this.users.add(rec.customerId);
    return rec;
  }

  // ----- tiers / milestones
  async listTiers(opts?: { activeOnly?: boolean }) {
    return [...this.tiers.values()]
      .filter((t) => !opts?.activeOnly || t.isActive)
      .sort((a, b) => a.threshold - b.threshold)
      .map((t) => ({ ...t }));
  }
  async findTier(id: string) {
    const t = this.tiers.get(id);
    return t ? { ...t } : null;
  }
  async updateTierAudited(id: string, patch: TierPatch, audit: RewardsAudit) {
    const t = this.tiers.get(id);
    if (!t) return null;
    if (
      patch.threshold !== undefined &&
      [...this.tiers.values()].some((o) => o.id !== id && o.threshold === patch.threshold)
    ) {
      return 'threshold_taken' as const;
    }
    const before = { ...t };
    Object.assign(t, patch);
    this.audits.push({ ...audit, before, after: { ...t } });
    return { ...t };
  }
  async countCompletedForPandit(panditId: string) {
    return this.completed.filter((b) => b.panditId === panditId).length;
  }
  async panditsWithCompletedAtLeast(min: number) {
    const counts = new Map<string, number>();
    for (const b of this.completed)
      if (b.panditId) counts.set(b.panditId, (counts.get(b.panditId) ?? 0) + 1);
    return [...counts]
      .filter(([, c]) => c >= min)
      .map(([panditId, count]) => ({ panditId, count }));
  }
  async listMilestones(panditId: string) {
    return this.milestones.filter((m) => m.panditId === panditId).map((m) => ({ ...m }));
  }
  async insertMilestone(m: Omit<MilestoneRecord, 'id'>) {
    if (this.milestones.some((x) => x.panditId === m.panditId && x.tierId === m.tierId))
      return null;
    const rec = { ...m, id: randomUUID() };
    this.milestones.push(rec);
    return { ...rec };
  }
  async setMilestoneBonusStatus(id: string, status: MilestoneBonusStatus) {
    const m = this.milestones.find((x) => x.id === id);
    if (m) m.bonusStatus = status;
  }
  async listPendingBonusMilestones(limit: number) {
    return this.milestones
      .filter((m) => m.bonusStatus === 'pending')
      .slice(0, limit)
      .map((m) => ({ ...m }));
  }
  async panditUserId(panditId: string) {
    return this.panditUsers.get(panditId) ?? null;
  }

  async panditProfileIdForUser(userId: string) {
    for (const [p, u] of this.panditUsers) if (u === userId) return p;
    return null;
  }

  // ----- loyalty
  async activeLoyaltyConfig() {
    const c = this.configs.find((x) => x.isActive);
    return c ? { ...c } : null;
  }
  async listLoyaltyConfigs() {
    return [...this.configs].sort((a, b) => b.version - a.version).map((c) => ({ ...c }));
  }
  async createLoyaltyConfigAudited(
    input: { paisePerPoint: number; referralPoints: number; createdBy: string },
    audit: RewardsAudit,
  ) {
    const before = this.configs.find((c) => c.isActive) ?? null;
    for (const c of this.configs) c.isActive = false;
    const rec: LoyaltyConfigRecord = {
      version: this.nextVersion++,
      paisePerPoint: input.paisePerPoint,
      referralPoints: input.referralPoints,
      isActive: true,
      isPlaceholder: false,
      createdBy: input.createdBy,
      createdAt: this.now(),
    };
    this.configs.push(rec);
    this.audits.push({ ...audit, before: before && { ...before }, after: { ...rec } });
    return { ...rec };
  }
  async insertLedger(entry: NewLedgerEntry) {
    if (
      this.ledger.some(
        (e) => e.reason === entry.reason && e.refType === entry.refType && e.refId === entry.refId,
      )
    ) {
      return false;
    }
    this.ledger.push({ ...entry, id: randomUUID(), createdAt: this.now() });
    return true;
  }
  async insertLedgerAudited(entry: NewLedgerEntry, audit: RewardsAudit) {
    const ok = await this.insertLedger(entry);
    if (ok) this.audits.push({ ...audit });
    return ok;
  }
  async balance(userId: string) {
    return this.ledger.filter((e) => e.userId === userId).reduce((s, e) => s + e.points, 0);
  }
  async listLedger(userId: string, page: CursorPage<TimeIdCursor>) {
    return this.ledger
      .filter((e) => e.userId === userId && beforeCursor(e.createdAt, e.id, page.after))
      .sort(newestFirst((e) => e.createdAt))
      .slice(0, page.limit)
      .map((e) => ({ ...e }));
  }
  async userExists(userId: string) {
    return this.users.has(userId);
  }

  // ----- referrals
  async getOrCreateCode(userId: string, generate: () => string) {
    const have = this.codes.get(userId);
    if (have) return have;
    for (;;) {
      const code = generate();
      if ([...this.codes.values()].includes(code)) continue;
      this.codes.set(userId, code);
      return code;
    }
  }
  async findCodeOwner(code: string) {
    for (const [u, c] of this.codes) if (c === code) return u;
    return null;
  }
  async findReferralByReferee(refereeId: string) {
    const r = this.referrals.find((x) => x.refereeId === refereeId);
    return r ? { ...r } : null;
  }
  async insertReferral(r: {
    referrerId: string;
    refereeId: string;
    code: string;
    appliedAt: Date;
  }) {
    if (this.referrals.some((x) => x.refereeId === r.refereeId)) return null;
    const rec: ReferralRecord = {
      id: randomUUID(),
      ...r,
      status: 'pending',
      rewardedAt: null,
      rewardedBookingId: null,
    };
    this.referrals.push(rec);
    return { ...rec };
  }
  async markReferralRewarded(id: string, bookingId: string, at: Date) {
    const r = this.referrals.find((x) => x.id === id);
    if (!r || r.status === 'rewarded') return false;
    r.status = 'rewarded';
    r.rewardedAt = at;
    r.rewardedBookingId = bookingId;
    return true;
  }
  async referralStats(referrerId: string) {
    const mine = this.referrals.filter((r) => r.referrerId === referrerId);
    const pointsEarned = this.ledger
      .filter(
        (e) =>
          e.userId === referrerId &&
          e.reason === 'referral_referrer' &&
          mine.some((r) => r.id === e.refId),
      )
      .reduce((s, e) => s + e.points, 0);
    return {
      total: mine.length,
      rewarded: mine.filter((r) => r.status === 'rewarded').length,
      pointsEarned,
    };
  }
  async listReferrals(q: { status?: ReferralStatus; userId?: string } & CursorPage<TimeIdCursor>) {
    return this.referrals
      .filter(
        (r) =>
          (!q.status || r.status === q.status) &&
          (!q.userId || r.referrerId === q.userId || r.refereeId === q.userId) &&
          beforeCursor(r.appliedAt, r.id, q.after),
      )
      .sort(newestFirst((r) => r.appliedAt))
      .slice(0, q.limit)
      .map((r) => ({ ...r }));
  }
  async userHasBooking(userId: string) {
    return this.bookingOwners.has(userId);
  }
  async firstCompletedBookingOf(userId: string) {
    const rows = this.completed
      .filter((b) => b.customerId === userId)
      .sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
    return rows[0] ? { ...rows[0] } : null;
  }
  async pendingReferralsWithCompletedBooking(limit: number) {
    const out: Array<{ referral: ReferralRecord; booking: CompletedBookingRef }> = [];
    for (const r of this.referrals.filter((x) => x.status === 'pending')) {
      const booking = await this.firstCompletedBookingOf(r.refereeId);
      if (booking) out.push({ referral: { ...r }, booking });
      if (out.length >= limit) break;
    }
    return out;
  }
  async listCompletedSince(since: Date, limit: number) {
    return this.completed
      .filter((b) => b.completedAt.getTime() >= since.getTime())
      .slice(0, limit)
      .map((b) => ({ ...b }));
  }
}

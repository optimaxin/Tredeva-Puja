import type {
  LoyaltyReason,
  LoyaltyRefType,
  MilestoneBonusStatus,
  ReferralStatus,
} from '../../../db/schema/rewards.js';

export const REWARDS_REPOSITORY = Symbol('REWARDS_REPOSITORY');

export interface TierRecord {
  id: string;
  threshold: number;
  nameEn: string;
  nameHi: string;
  bonusPaise: number;
  perksEn: string;
  perksHi: string;
  isActive: boolean;
}
export type TierPatch = Partial<Omit<TierRecord, 'id'>>;

export interface MilestoneRecord {
  id: string;
  panditId: string;
  tierId: string;
  threshold: number;
  bonusPaise: number;
  bonusStatus: MilestoneBonusStatus;
  achievedAt: Date;
}

export interface LoyaltyConfigRecord {
  version: number;
  paisePerPoint: number;
  referralPoints: number;
  isActive: boolean;
  isPlaceholder: boolean;
  createdBy: string | null;
  createdAt: Date;
}

export interface LedgerEntry {
  id: string;
  userId: string;
  points: number;
  reason: LoyaltyReason;
  refType: LoyaltyRefType;
  refId: string;
  note: string | null;
  actorUserId: string | null;
  createdAt: Date;
}
export type NewLedgerEntry = Omit<LedgerEntry, 'id' | 'createdAt'>;

export interface ReferralRecord {
  id: string;
  referrerId: string;
  refereeId: string;
  code: string;
  status: ReferralStatus;
  appliedAt: Date;
  rewardedAt: Date | null;
  rewardedBookingId: string | null;
}

/** What the reward rules need to know about a completed booking. */
export interface CompletedBookingRef {
  bookingId: string;
  customerId: string;
  panditId: string | null;
  taxablePaise: number;
  completedAt: Date;
}

/** Audit row written in the SAME transaction as an admin change. before/after are redacted by the repository. */
export interface RewardsAudit {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  ip: string | null;
}

export interface CursorPage<C> {
  after?: C;
  limit: number;
}
export type TimeIdCursor = { at: string; id: string };

export interface RewardsRepository {
  // ----------------------------------------------------------------------------- tiers / milestones
  listTiers(opts?: { activeOnly?: boolean }): Promise<TierRecord[]>;
  findTier(id: string): Promise<TierRecord | null>;
  /** Null when the threshold collides with another tier. */
  updateTierAudited(
    id: string,
    patch: TierPatch,
    audit: RewardsAudit,
  ): Promise<TierRecord | null | 'threshold_taken'>;
  /** Completed bookings (status completed or reviewed) of a pandit profile, lifetime. */
  countCompletedForPandit(panditId: string): Promise<number>;
  /** Pandit profiles with at least `min` completed bookings (reconcile). */
  panditsWithCompletedAtLeast(min: number): Promise<Array<{ panditId: string; count: number }>>;
  listMilestones(panditId: string): Promise<MilestoneRecord[]>;
  /** Null when this pandit already has this tier (never double-awards). */
  insertMilestone(m: Omit<MilestoneRecord, 'id'>): Promise<MilestoneRecord | null>;
  setMilestoneBonusStatus(id: string, status: MilestoneBonusStatus): Promise<void>;
  listPendingBonusMilestones(limit: number): Promise<MilestoneRecord[]>;
  panditUserId(panditId: string): Promise<string | null>;
  /** The pandit profile id of a user (bookings reference the profile), or null for a non-pandit. */
  panditProfileIdForUser(userId: string): Promise<string | null>;

  // ----------------------------------------------------------------------------- loyalty
  activeLoyaltyConfig(): Promise<LoyaltyConfigRecord | null>;
  listLoyaltyConfigs(): Promise<LoyaltyConfigRecord[]>;
  /** Inserts a NEW version and deactivates the old one in one transaction. */
  createLoyaltyConfigAudited(
    input: { paisePerPoint: number; referralPoints: number; createdBy: string },
    audit: RewardsAudit,
  ): Promise<LoyaltyConfigRecord>;
  /** False when (reason, refType, refId) already exists: nothing is written. */
  insertLedger(entry: NewLedgerEntry): Promise<boolean>;
  /** Same, with an audit row in the same transaction (admin adjustments). */
  insertLedgerAudited(entry: NewLedgerEntry, audit: RewardsAudit): Promise<boolean>;
  balance(userId: string): Promise<number>;
  listLedger(userId: string, page: CursorPage<TimeIdCursor>): Promise<LedgerEntry[]>;
  userExists(userId: string): Promise<boolean>;

  // ----------------------------------------------------------------------------- referrals
  /** The user's code, issued on first call (race-safe). */
  getOrCreateCode(userId: string, generate: () => string): Promise<string>;
  findCodeOwner(code: string): Promise<string | null>;
  findReferralByReferee(refereeId: string): Promise<ReferralRecord | null>;
  /** Null when the referee already has a referral (unique) . */
  insertReferral(r: {
    referrerId: string;
    refereeId: string;
    code: string;
    appliedAt: Date;
  }): Promise<ReferralRecord | null>;
  markReferralRewarded(id: string, bookingId: string, at: Date): Promise<boolean>;
  referralStats(
    referrerId: string,
  ): Promise<{ total: number; rewarded: number; pointsEarned: number }>;
  listReferrals(
    q: { status?: ReferralStatus; userId?: string } & CursorPage<TimeIdCursor>,
  ): Promise<ReferralRecord[]>;
  /** True when the user has ANY booking row (the apply window closes at the first booking). */
  userHasBooking(userId: string): Promise<boolean>;
  /** Pending referrals whose referee has a completed booking (reconcile): the earliest completed one. */
  pendingReferralsWithCompletedBooking(
    limit: number,
  ): Promise<Array<{ referral: ReferralRecord; booking: CompletedBookingRef }>>;
  /** The referee's earliest completed booking, if any. */
  firstCompletedBookingOf(userId: string): Promise<CompletedBookingRef | null>;

  // ----------------------------------------------------------------------------- reconcile feeds
  listCompletedSince(since: Date, limit: number): Promise<CompletedBookingRef[]>;
}

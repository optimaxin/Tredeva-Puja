import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { panditProfiles } from './pandits.js';
import { users } from './users.js';

/** Phase 9d domain constants. The SQL checks in 0024_rewards.sql mirror these lists. */
export const LOYALTY_REASONS = [
  'review',
  'booking_completed',
  'referral_referrer',
  'referral_referee',
  'admin_adjustment',
] as const;
export type LoyaltyReason = (typeof LOYALTY_REASONS)[number];
export const LOYALTY_REF_TYPES = ['review', 'booking', 'referral', 'admin'] as const;
export type LoyaltyRefType = (typeof LOYALTY_REF_TYPES)[number];
export const MILESTONE_BONUS_STATUSES = ['none', 'pending', 'credited'] as const;
export type MilestoneBonusStatus = (typeof MILESTONE_BONUS_STATUSES)[number];
export const REFERRAL_STATUSES = ['pending', 'rewarded'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const rewardTiers = pgTable(
  'reward_tiers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threshold: integer('threshold').notNull(),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    bonusPaise: integer('bonus_paise').notNull().default(0),
    perksEn: text('perks_en').notNull().default(''),
    perksHi: text('perks_hi').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reward_tiers_threshold_key').on(t.threshold),
    check('reward_tiers_threshold_check', sql`${t.threshold} between 1 and 100000`),
    check('reward_tiers_name_en_check', sql`length(btrim(${t.nameEn})) between 1 and 80`),
    check('reward_tiers_name_hi_check', sql`length(btrim(${t.nameHi})) between 1 and 80`),
    check('reward_tiers_bonus_check', sql`${t.bonusPaise} between 0 and 100000000`),
    check(
      'reward_tiers_perks_check',
      sql`length(${t.perksEn}) <= 1000 and length(${t.perksHi}) <= 1000`,
    ),
  ],
);

export const panditMilestones = pgTable(
  'pandit_milestones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    tierId: uuid('tier_id')
      .notNull()
      .references(() => rewardTiers.id, { onDelete: 'restrict' }),
    threshold: integer('threshold').notNull(),
    bonusPaise: integer('bonus_paise').notNull().default(0),
    bonusStatus: text('bonus_status').$type<MilestoneBonusStatus>().notNull().default('none'),
    achievedAt: timestamp('achieved_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('pandit_milestones_pandit_tier_key').on(t.panditId, t.tierId),
    index('pandit_milestones_bonus_pending_idx')
      .on(t.achievedAt)
      .where(sql`${t.bonusStatus} = 'pending'`),
    check('pandit_milestones_threshold_check', sql`${t.threshold} >= 1`),
    check('pandit_milestones_bonus_check', sql`${t.bonusPaise} >= 0`),
    check(
      'pandit_milestones_bonus_status_check',
      sql`${t.bonusStatus} in (${inList(MILESTONE_BONUS_STATUSES)})`,
    ),
    check(
      'pandit_milestones_bonus_consistent_check',
      sql`${t.bonusPaise} > 0 or ${t.bonusStatus} = 'none'`,
    ),
  ],
);

export const loyaltyConfig = pgTable(
  'loyalty_config',
  {
    version: integer('version').primaryKey().generatedByDefaultAsIdentity(),
    paisePerPoint: integer('paise_per_point').notNull().default(1000),
    referralPoints: integer('referral_points').notNull().default(200),
    isActive: boolean('is_active').notNull().default(false),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('loyalty_config_one_active_idx')
      .on(sql`(true)`)
      .where(sql`${t.isActive}`),
    check(
      'loyalty_config_paise_per_point_check',
      sql`${t.paisePerPoint} between 100 and 100000000`,
    ),
    check('loyalty_config_referral_points_check', sql`${t.referralPoints} between 0 and 1000000`),
  ],
);

/** Append-only (a DB trigger refuses update, delete and truncate). Balance = sum(points), never stored. */
export const loyaltyLedger = pgTable(
  'loyalty_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    points: integer('points').notNull(),
    reason: text('reason').$type<LoyaltyReason>().notNull(),
    refType: text('ref_type').$type<LoyaltyRefType>().notNull(),
    refId: text('ref_id').notNull(),
    note: text('note'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('loyalty_ledger_idem_key').on(t.reason, t.refType, t.refId),
    index('loyalty_ledger_user_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    check(
      'loyalty_ledger_points_check',
      sql`${t.points} <> 0 and ${t.points} between -1000000 and 1000000`,
    ),
    check('loyalty_ledger_reason_check', sql`${t.reason} in (${inList(LOYALTY_REASONS)})`),
    check('loyalty_ledger_ref_type_check', sql`${t.refType} in (${inList(LOYALTY_REF_TYPES)})`),
    check('loyalty_ledger_ref_id_check', sql`length(${t.refId}) between 1 and 100`),
    check('loyalty_ledger_note_check', sql`${t.note} is null or length(${t.note}) <= 500`),
    check(
      'loyalty_ledger_sign_check',
      sql`${t.points} > 0 or (${t.reason} = 'admin_adjustment' and ${t.note} is not null and ${t.actorUserId} is not null)`,
    ),
  ],
);

export const referralCodes = pgTable(
  'referral_codes',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('referral_codes_code_key').on(t.code),
    check('referral_codes_code_check', sql`${t.code} ~ '^[A-HJ-NP-Z2-9]{8}$'`),
  ],
);

export const referrals = pgTable(
  'referrals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refereeId: uuid('referee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    status: text('status').$type<ReferralStatus>().notNull().default('pending'),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
    rewardedAt: timestamp('rewarded_at', { withTimezone: true }),
    rewardedBookingId: uuid('rewarded_booking_id').references(() => bookings.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    uniqueIndex('referrals_referee_key').on(t.refereeId),
    index('referrals_referrer_idx').on(t.referrerId, t.appliedAt.desc(), t.id.desc()),
    index('referrals_status_idx').on(t.status, t.appliedAt.desc(), t.id.desc()),
    check('referrals_no_self_check', sql`${t.referrerId} <> ${t.refereeId}`),
    check('referrals_status_check', sql`${t.status} in (${inList(REFERRAL_STATUSES)})`),
    check(
      'referrals_rewarded_check',
      sql`(${t.status} = 'rewarded') = (${t.rewardedAt} is not null)`,
    ),
  ],
);

export type RewardTierRow = typeof rewardTiers.$inferSelect;
export type PanditMilestoneRow = typeof panditMilestones.$inferSelect;
export type LoyaltyConfigRow = typeof loyaltyConfig.$inferSelect;
export type LoyaltyLedgerRow = typeof loyaltyLedger.$inferSelect;
export type ReferralRow = typeof referrals.$inferSelect;

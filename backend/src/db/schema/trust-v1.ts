import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { panditProfiles } from './pandits.js';
import { trustFlags } from './realtime.js';
import { users } from './users.js';

/** Phase 9c domain constants. The SQL checks in 0023_trust_v1.sql mirror these lists. */
export const MYSTERY_SHOP_STATUSES = ['assigned', 'done', 'cancelled'] as const;
export type MysteryShopStatus = (typeof MYSTERY_SHOP_STATUSES)[number];
export const MYSTERY_SHOP_OUTCOMES = ['pass', 'fail', 'inconclusive'] as const;
export type MysteryShopOutcome = (typeof MYSTERY_SHOP_OUTCOMES)[number];
export const PENALTY_STATUSES = ['proposed', 'approved', 'rejected'] as const;
export type PenaltyStatus = (typeof PENALTY_STATUSES)[number];
export const PENALTY_KINDS = ['warning', 'suspension', 'deactivation'] as const;
export type PenaltyKind = (typeof PENALTY_KINDS)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const trustRules = pgTable(
  'trust_rules',
  {
    version: integer('version').primaryKey().generatedByDefaultAsIdentity(),
    isActive: boolean('is_active').notNull().default(false),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    rejectWindowDays: integer('reject_window_days').notNull().default(7),
    rejectMinOffers: integer('reject_min_offers').notNull().default(10),
    rejectRatioBps: integer('reject_ratio_bps').notNull().default(7000),
    repeatMinCompleted: integer('repeat_min_completed').notNull().default(3),
    repeatWindowDays: integer('repeat_window_days').notNull().default(90),
    repeatGapDays: integer('repeat_gap_days').notNull().default(45),
    penaltyWindowDays: integer('penalty_window_days').notNull().default(180),
    penaltyStep1Paise: integer('penalty_step1_paise').notNull().default(200000),
    penaltyStep2Paise: integer('penalty_step2_paise').notNull().default(500000),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('trust_rules_one_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
    index('trust_rules_created_by_idx')
      .on(t.createdBy)
      .where(sql`${t.createdBy} is not null`),
    check(
      'trust_rules_positive_check',
      sql`${t.rejectWindowDays} between 1 and 90 and ${t.rejectMinOffers} between 1 and 1000 and ${t.repeatMinCompleted} between 1 and 100 and ${t.repeatWindowDays} between 1 and 730 and ${t.repeatGapDays} between 1 and 365 and ${t.penaltyWindowDays} between 1 and 730`,
    ),
    check('trust_rules_ratio_check', sql`${t.rejectRatioBps} between 1 and 10000`),
    check('trust_rules_amounts_check', sql`${t.penaltyStep1Paise} >= 0 and ${t.penaltyStep2Paise} >= 0`),
  ],
);

export const mysteryShops = pgTable(
  'mystery_shops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'restrict' }),
    shopperUserId: uuid('shopper_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    checklist: text('checklist').notNull(),
    status: text('status').$type<MysteryShopStatus>().notNull().default('assigned'),
    outcome: text('outcome').$type<MysteryShopOutcome>(),
    notes: text('notes'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    flagId: uuid('flag_id').references(() => trustFlags.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('mystery_shops_queue_idx').on(t.status, t.dueDate, t.id),
    index('mystery_shops_pandit_idx').on(t.panditId),
    index('mystery_shops_shopper_idx').on(t.shopperUserId, t.status),
    index('mystery_shops_booking_idx')
      .on(t.bookingId)
      .where(sql`${t.bookingId} is not null`),
    index('mystery_shops_flag_idx')
      .on(t.flagId)
      .where(sql`${t.flagId} is not null`),
    index('mystery_shops_created_by_idx').on(t.createdBy),
    check('mystery_shops_status_check', sql`${t.status} in (${inList(MYSTERY_SHOP_STATUSES)})`),
    check(
      'mystery_shops_outcome_check',
      sql`${t.outcome} is null or ${t.outcome} in (${inList(MYSTERY_SHOP_OUTCOMES)})`,
    ),
    check('mystery_shops_checklist_check', sql`length(${t.checklist}) between 1 and 2000`),
    check('mystery_shops_notes_check', sql`${t.notes} is null or length(${t.notes}) <= 1000`),
    check(
      'mystery_shops_done_check',
      sql`(${t.status} = 'done') = (${t.outcome} is not null and ${t.completedAt} is not null)`,
    ),
  ],
);

export const penalties = pgTable(
  'penalties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    flagId: uuid('flag_id')
      .notNull()
      .references(() => trustFlags.id, { onDelete: 'restrict' }),
    proposedBy: uuid('proposed_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    status: text('status').$type<PenaltyStatus>().notNull().default('proposed'),
    proposedStep: smallint('proposed_step').notNull(),
    step: smallint('step'),
    kind: text('kind').$type<PenaltyKind>(),
    deductionPaise: integer('deduction_paise'),
    rulesVersion: integer('rules_version').references(() => trustRules.version, { onDelete: 'restrict' }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('penalties_one_per_flag_key')
      .on(t.flagId)
      .where(sql`${t.status} <> 'rejected'`),
    index('penalties_ladder_idx')
      .on(t.panditId, t.decidedAt.desc())
      .where(sql`${t.status} = 'approved'`),
    index('penalties_queue_idx').on(t.status, t.createdAt.desc(), t.id.desc()),
    index('penalties_unapplied_idx')
      .on(t.decidedAt)
      .where(sql`${t.status} = 'approved' and ${t.appliedAt} is null`),
    index('penalties_proposed_by_idx').on(t.proposedBy),
    index('penalties_decided_by_idx')
      .on(t.decidedBy)
      .where(sql`${t.decidedBy} is not null`),
    index('penalties_rules_version_idx')
      .on(t.rulesVersion)
      .where(sql`${t.rulesVersion} is not null`),
    check('penalties_status_check', sql`${t.status} in (${inList(PENALTY_STATUSES)})`),
    check('penalties_kind_check', sql`${t.kind} is null or ${t.kind} in (${inList(PENALTY_KINDS)})`),
    check(
      'penalties_steps_check',
      sql`${t.proposedStep} between 1 and 3 and (${t.step} is null or ${t.step} between 1 and 3)`,
    ),
    check('penalties_reason_check', sql`length(${t.reason}) between 1 and 1000`),
    check('penalties_note_check', sql`${t.decisionNote} is null or length(${t.decisionNote}) <= 1000`),
    check('penalties_deduction_check', sql`${t.deductionPaise} is null or ${t.deductionPaise} >= 0`),
    check(
      'penalties_decided_check',
      sql`(${t.status} = 'proposed') = (${t.decidedBy} is null and ${t.decidedAt} is null)`,
    ),
    check(
      'penalties_approved_check',
      sql`(${t.status} = 'approved') = (${t.step} is not null and ${t.kind} is not null and ${t.deductionPaise} is not null)`,
    ),
    check('penalties_applied_check', sql`${t.appliedAt} is null or ${t.status} = 'approved'`),
    check('penalties_four_eyes_check', sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.proposedBy}`),
  ],
);

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { panditProfiles } from './pandits.js';
import { users } from './users.js';

/** Phase 9a. The SQL checks in 0021_reviews.sql mirror these lists. RLS (deny-all) exists only in the migration. */
export const REVIEW_STATUSES = ['published', 'hidden'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_CALL_STATUSES = [
  'pending',
  'in_progress',
  'done',
  'unreachable',
  'skipped',
] as const;
export type ReviewCallStatus = (typeof REVIEW_CALL_STATUSES)[number];
export const REVIEW_TAG_VALUES = [
  'punctual',
  'knowledgeable',
  'respectful',
  'clean_rituals',
  'clear_explanation',
  'good_communication',
  'late',
  'unprofessional',
  'asked_extra_money',
  'shared_contact',
] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export interface ReviewCallOutcomeRow {
  at: string;
  by: string;
  reached: boolean;
  satisfaction: number | null;
  onTime: boolean | null;
  contactSharedOffPlatform: boolean | null;
  askedExtraMoney: boolean | null;
  qualityConcerns: string | null;
  notes: string | null;
  scriptVersion: number | null;
}

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    rating: smallint('rating').notNull(),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    text: text('text'),
    status: text('status').$type<ReviewStatus>().notNull().default('published'),
    hiddenReason: text('hidden_reason'),
    hiddenBy: uuid('hidden_by').references(() => users.id, { onDelete: 'set null' }),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reviews_booking_key').on(t.bookingId),
    index('reviews_pandit_published_idx')
      .on(t.panditId, t.createdAt.desc(), t.id.desc())
      .where(sql`${t.status} = 'published'`),
    index('reviews_admin_idx').on(t.createdAt.desc(), t.id.desc()),
    index('reviews_customer_idx').on(t.customerId),
    index('reviews_hidden_by_idx')
      .on(t.hiddenBy)
      .where(sql`${t.hiddenBy} is not null`),
    check('reviews_rating_check', sql`${t.rating} between 1 and 5`),
    check('reviews_status_check', sql`${t.status} in (${inList(REVIEW_STATUSES)})`),
    check('reviews_text_check', sql`${t.text} is null or char_length(${t.text}) between 1 and 1000`),
    check(
      'reviews_tags_check',
      sql`${t.tags} <@ array[${inList(REVIEW_TAG_VALUES)}]::text[] and cardinality(${t.tags}) <= 10`,
    ),
  ],
);
export type ReviewRow = typeof reviews.$inferSelect;

export const panditRatingStats = pgTable(
  'pandit_rating_stats',
  {
    panditId: uuid('pandit_id')
      .primaryKey()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    reviewCount: integer('review_count').notNull().default(0),
    ratingSum: integer('rating_sum').notNull().default(0),
    star1: integer('star1').notNull().default(0),
    star2: integer('star2').notNull().default(0),
    star3: integer('star3').notNull().default(0),
    star4: integer('star4').notNull().default(0),
    star5: integer('star5').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'pandit_rating_stats_check',
      sql`${t.star1} >= 0 and ${t.star2} >= 0 and ${t.star3} >= 0 and ${t.star4} >= 0 and ${t.star5} >= 0 and ${t.ratingSum} >= 0
        and ${t.reviewCount} = ${t.star1} + ${t.star2} + ${t.star3} + ${t.star4} + ${t.star5}
        and ${t.ratingSum} = ${t.star1} + 2 * ${t.star2} + 3 * ${t.star3} + 4 * ${t.star4} + 5 * ${t.star5}`,
    ),
  ],
);
export type PanditRatingStatsRow = typeof panditRatingStats.$inferSelect;

export const reviewsConfig = pgTable(
  'reviews_config',
  {
    version: integer('version').primaryKey(),
    creditPoints: integer('credit_points').notNull(),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    isActive: boolean('is_active').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reviews_config_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
    index('reviews_config_created_by_idx')
      .on(t.createdBy)
      .where(sql`${t.createdBy} is not null`),
    check('reviews_config_points_check', sql`${t.creditPoints} between 0 and 100000`),
  ],
);
export type ReviewsConfigRow = typeof reviewsConfig.$inferSelect;

export const reviewCallScript = pgTable(
  'review_call_script',
  {
    version: integer('version').primaryKey(),
    textEn: text('text_en').notNull(),
    textHi: text('text_hi').notNull(),
    isActive: boolean('is_active').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('review_call_script_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
    index('review_call_script_created_by_idx')
      .on(t.createdBy)
      .where(sql`${t.createdBy} is not null`),
    check(
      'review_call_script_text_check',
      sql`char_length(${t.textEn}) between 1 and 5000 and char_length(${t.textHi}) between 1 and 5000`,
    ),
  ],
);
export type ReviewCallScriptRow = typeof reviewCallScript.$inferSelect;

export const reviewCalls = pgTable(
  'review_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    status: text('status').$type<ReviewCallStatus>().notNull().default('pending'),
    dueBy: timestamp('due_by', { withTimezone: true }).notNull(),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    attempts: smallint('attempts').notNull().default(0),
    scriptVersion: integer('script_version'),
    outcomes: jsonb('outcomes').$type<ReviewCallOutcomeRow[]>().notNull().default([]),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('review_calls_booking_key').on(t.bookingId),
    index('review_calls_queue_idx').on(t.status, t.dueBy, t.id),
    index('review_calls_assignee_idx')
      .on(t.assignedTo)
      .where(sql`${t.assignedTo} is not null`),
    index('review_calls_customer_idx').on(t.customerId),
    index('review_calls_pandit_idx').on(t.panditId),
    check('review_calls_status_check', sql`${t.status} in (${inList(REVIEW_CALL_STATUSES)})`),
    check('review_calls_attempts_check', sql`${t.attempts} between 0 and 3`),
    check(
      'review_calls_assignee_check',
      sql`${t.status} not in ('in_progress', 'done') or ${t.assignedTo} is not null`,
    ),
  ],
);
export type ReviewCallRow = typeof reviewCalls.$inferSelect;

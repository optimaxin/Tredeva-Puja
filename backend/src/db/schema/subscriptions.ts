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
import { users } from './users.js';

/**
 * Phase 8c domain constants. The SQL checks in 0018_subscriptions.sql mirror these lists
 * (the plan-immutability trigger and the seed rows live only in the migration).
 */
export const SUBSCRIPTION_PERIODS = ['monthly', 'yearly'] as const;
export type SubscriptionPeriod = (typeof SUBSCRIPTION_PERIODS)[number];
export const SUBSCRIPTION_STATUSES = [
  'created',
  'authenticated',
  'active',
  'pending',
  'halted',
  'paused',
  'cancelled',
  'completed',
  'expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
/** Terminal: never leaves this state. Every other status is "open" (at most one per user, a partial unique index). */
export const TERMINAL_SUBSCRIPTION_STATUSES = ['cancelled', 'completed', 'expired'] as const;
export const OPEN_SUBSCRIPTION_STATUSES = [
  'created',
  'authenticated',
  'active',
  'pending',
  'halted',
  'paused',
] as const;
export const SUBSCRIPTION_PROVIDERS = ['razorpay', 'fake'] as const;
export type SubscriptionProviderName = (typeof SUBSCRIPTION_PROVIDERS)[number];
export const SUBSCRIPTION_CHARGE_STATUSES = ['captured', 'failed', 'refunded'] as const;
export type SubscriptionChargeStatus = (typeof SUBSCRIPTION_CHARGE_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const subscriptionPlans = pgTable(
  'subscription_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    period: text('period').$type<SubscriptionPeriod>().notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').$type<'INR'>().notNull().default('INR'),
    totalCount: integer('total_count').notNull(),
    razorpayPlanId: text('razorpay_plan_id'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    sort: integer('sort').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('subscription_plans_code_key').on(t.code),
    uniqueIndex('subscription_plans_provider_plan_key').on(t.razorpayPlanId),
    check('subscription_plans_period_check', sql`${t.period} in (${inList(SUBSCRIPTION_PERIODS)})`),
    check(
      'subscription_plans_amount_check',
      sql`${t.amountPaise} >= 100 and ${t.amountPaise} <= 100000000`,
    ),
    check('subscription_plans_total_count_check', sql`${t.totalCount} between 1 and 1200`),
  ],
);
export type SubscriptionPlanRow = typeof subscriptionPlans.$inferSelect;

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: 'restrict' }),
    provider: text('provider').$type<SubscriptionProviderName>().notNull(),
    providerSubscriptionId: text('provider_subscription_id').notNull(),
    status: text('status').$type<SubscriptionStatus>().notNull().default('created'),
    totalCount: integer('total_count').notNull(),
    paidCount: integer('paid_count').notNull().default(0),
    remainingCount: integer('remaining_count'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    chargeAt: timestamp('charge_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    expireBy: timestamp('expire_by', { withTimezone: true }),
    cancelAtCycleEnd: boolean('cancel_at_cycle_end').notNull().default(false),
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    lastEventAt: timestamp('last_event_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('subscriptions_provider_sub_key').on(t.providerSubscriptionId),
    index('subscriptions_user_idx').on(t.userId, t.createdAt),
    index('subscriptions_plan_idx').on(t.planId),
    index('subscriptions_status_idx').on(t.status, t.createdAt),
    index('subscriptions_user_period_idx').on(t.userId, t.currentPeriodEnd),
    index('subscriptions_open_sync_idx')
      .on(t.lastSyncedAt)
      .where(sql`${t.status} in (${inList(OPEN_SUBSCRIPTION_STATUSES)})`),
    uniqueIndex('subscriptions_one_open_per_user_key')
      .on(t.userId)
      .where(sql`${t.status} in (${inList(OPEN_SUBSCRIPTION_STATUSES)})`),
    check(
      'subscriptions_provider_check',
      sql`${t.provider} in (${inList(SUBSCRIPTION_PROVIDERS)})`,
    ),
    check('subscriptions_status_check', sql`${t.status} in (${inList(SUBSCRIPTION_STATUSES)})`),
    check('subscriptions_paid_count_check', sql`${t.paidCount} >= 0`),
  ],
);
export type SubscriptionRow = typeof subscriptions.$inferSelect;

export const subscriptionCharges = pgTable(
  'subscription_charges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    providerPaymentId: text('provider_payment_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').$type<'INR'>().notNull().default('INR'),
    status: text('status').$type<SubscriptionChargeStatus>().notNull().default('captured'),
    method: text('method'),
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
    providerEventId: text('provider_event_id'),
    receiptEmailedAt: timestamp('receipt_emailed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('subscription_charges_payment_key').on(t.providerPaymentId),
    index('subscription_charges_user_idx').on(t.userId, t.paidAt),
    index('subscription_charges_sub_idx').on(t.subscriptionId, t.paidAt),
    check('subscription_charges_amount_check', sql`${t.amountPaise} > 0`),
    check(
      'subscription_charges_status_check',
      sql`${t.status} in (${inList(SUBSCRIPTION_CHARGE_STATUSES)})`,
    ),
  ],
);
export type SubscriptionChargeRow = typeof subscriptionCharges.$inferSelect;

export const subscriptionWebhookEvents = pgTable(
  'subscription_webhook_events',
  {
    eventId: text('event_id').primaryKey(),
    eventType: text('event_type').notNull(),
    providerSubscriptionId: text('provider_subscription_id'),
    eventCreatedAt: timestamp('event_created_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    outcome: text('outcome'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    index('subscription_webhook_events_sub_idx').on(t.providerSubscriptionId, t.receivedAt),
    check('subscription_webhook_events_attempts_check', sql`${t.attempts} >= 0`),
  ],
);
export type SubscriptionWebhookEventRow = typeof subscriptionWebhookEvents.$inferSelect;

export const premiumGrants = pgTable(
  'premium_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    grantedUntil: timestamp('granted_until', { withTimezone: true }).notNull(),
    reason: text('reason').notNull(),
    grantedBy: uuid('granted_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('premium_grants_user_idx')
      .on(t.userId, t.grantedUntil)
      .where(sql`${t.revokedAt} is null`),
  ],
);
export type PremiumGrantRow = typeof premiumGrants.$inferSelect;

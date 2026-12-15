import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { addresses } from './addresses.js';
import { pujaCategories, pujaTypes } from './catalog.js';
import { familyMembers } from './family-members.js';
import { geographyPoint } from './geography.js';
import { panditProfiles } from './pandits.js';
import { users } from './users.js';

/**
 * Phase 5 domain constants. The SQL check constraints in 0010_bookings.sql mirror these lists.
 * (The btree_gist exclusion constraint `bookings_no_pandit_overlap`, the append-only and refund-cap triggers
 * and the `invoices` storage bucket exist only in the migration.)
 */
export const BOOKING_STATUSES = [
  'created',
  'payment_pending',
  'confirmed',
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
  'completed',
  'reviewed',
  'cancelled',
  'refunded',
  'failed',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Statuses in which a pandit is on the job (and the exclusion constraint applies). */
export const PANDIT_ACTIVE_STATUSES = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
] as const satisfies readonly BookingStatus[];

export const BOOKING_MODES = ['offline', 'online'] as const;
export type BookingMode = (typeof BOOKING_MODES)[number];
export const BOOKING_TIERS = ['standard', 'senior'] as const;
export type BookingTier = (typeof BOOKING_TIERS)[number];
export const ACTOR_ROLES = ['customer', 'pandit', 'admin', 'system'] as const;
export type ActorRole = (typeof ACTOR_ROLES)[number];
export const CANCELLED_BY = ['customer', 'admin', 'system'] as const;
export type CancelledBy = (typeof CANCELLED_BY)[number];

export const PAYMENT_PROVIDERS = ['razorpay', 'fake'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];
export const PAYMENT_STATUSES = [
  'created',
  'authorized',
  'captured',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const REFUND_STATUSES = [
  'requested',
  'pending_approval',
  'approved',
  'processing',
  'processed',
  'failed',
  'rejected',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const CITY_BAND_MATCH_TYPES = ['pincode_prefix', 'city', 'default'] as const;
export type CityBandMatchType = (typeof CITY_BAND_MATCH_TYPES)[number];
export const CITY_BANDS = ['A', 'B', 'C'] as const;
export type CityBandName = (typeof CITY_BANDS)[number];
export const RECONCILIATION_STATUSES = ['running', 'ok', 'mismatches', 'failed'] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const pricingConfig = pgTable(
  'pricing_config',
  {
    version: integer('version').primaryKey().generatedByDefaultAsIdentity(),
    isActive: boolean('is_active').notNull().default(false),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('pricing_config_one_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
    check('pricing_config_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

export const refundPolicy = pgTable(
  'refund_policy',
  {
    version: integer('version').primaryKey().generatedByDefaultAsIdentity(),
    isActive: boolean('is_active').notNull().default(false),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('refund_policy_one_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
    check('refund_policy_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

export const cityBands = pgTable(
  'city_bands',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchType: text('match_type').$type<CityBandMatchType>().notNull(),
    matchValue: text('match_value').notNull(),
    band: text('band').$type<CityBandName>().notNull(),
    multiplierBps: integer('multiplier_bps').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('city_bands_match_key')
      .on(t.matchType, t.matchValue)
      .where(sql`${t.active}`),
    check('city_bands_match_type_check', sql`${t.matchType} in (${inList(CITY_BAND_MATCH_TYPES)})`),
    check('city_bands_band_check', sql`${t.band} in (${inList(CITY_BANDS)})`),
    check('city_bands_multiplier_check', sql`${t.multiplierBps} between 10000 and 30000`),
  ],
);

export const festivalSurges = pgTable(
  'festival_surges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    multiplierBps: integer('multiplier_bps').notNull(),
    pujaTypeId: uuid('puja_type_id').references(() => pujaTypes.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => pujaCategories.id, { onDelete: 'cascade' }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('festival_surges_window_idx')
      .on(t.startsOn, t.endsOn)
      .where(sql`${t.active}`),
    check('festival_surges_dates_check', sql`${t.endsOn} >= ${t.startsOn}`),
    check('festival_surges_multiplier_check', sql`${t.multiplierBps} between 10000 and 30000`),
    check('festival_surges_scope_check', sql`${t.pujaTypeId} is null or ${t.categoryId} is null`),
  ],
);

export const shubhMuhurats = pgTable(
  'shubh_muhurats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'cascade' }),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    premiumBps: integer('premium_bps').notNull().default(600),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('shubh_muhurats_lookup_idx')
      .on(t.pujaTypeId, t.startsAt)
      .where(sql`${t.active}`),
    check('shubh_muhurats_window_check', sql`${t.endsAt} > ${t.startsAt}`),
    check('shubh_muhurats_length_check', sql`${t.endsAt} - ${t.startsAt} <= interval '1 day'`),
    check('shubh_muhurats_premium_check', sql`${t.premiumBps} between 0 and 3000`),
  ],
);

export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'restrict' }),
    mode: text('mode').$type<BookingMode>().notNull(),
    status: text('status').$type<BookingStatus>().notNull().default('created'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    bufferMinutes: integer('buffer_minutes').notNull().default(45),
    addressId: uuid('address_id').references(() => addresses.id, { onDelete: 'set null' }),
    addressSnapshotEnc: text('address_snapshot_enc'),
    city: text('city'),
    state: text('state'),
    pincode: text('pincode'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    location: geographyPoint('location'),
    familyMemberId: uuid('family_member_id').references(() => familyMembers.id, {
      onDelete: 'set null',
    }),
    sankalpName: text('sankalp_name'),
    gotra: text('gotra'),
    language: text('language').notNull().default('hi'),
    tier: text('tier').$type<BookingTier>().notNull().default('standard'),
    notes: text('notes'),
    quote: jsonb('quote').$type<Record<string, unknown>>().notNull(),
    totalPaise: integer('total_paise').notNull(),
    configVersion: integer('config_version')
      .notNull()
      .references(() => pricingConfig.version, { onDelete: 'restrict' }),
    quoteExpiresAt: timestamp('quote_expires_at', { withTimezone: true }),
    panditId: uuid('pandit_id').references(() => panditProfiles.id, { onDelete: 'restrict' }),
    cancelledBy: text('cancelled_by').$type<CancelledBy>(),
    cancelReason: text('cancel_reason'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bookings_code_key').on(t.code),
    index('bookings_customer_idx').on(t.customerId, t.createdAt.desc(), t.id.desc()),
    // 0023 (trust anomaly jobs)
    index('bookings_completed_pair_idx')
      .on(t.completedAt, t.customerId, t.panditId)
      .where(sql`${t.completedAt} is not null and ${t.panditId} is not null`),
    index('bookings_pandit_completed_idx')
      .on(t.panditId, t.completedAt.desc())
      .where(sql`${t.completedAt} is not null and ${t.panditId} is not null`),
    index('bookings_status_scheduled_idx').on(t.status, t.scheduledFor),
    index('bookings_pandit_scheduled_idx')
      .on(t.panditId, t.scheduledFor)
      .where(sql`${t.panditId} is not null and ${t.status} in (${inList(PANDIT_ACTIVE_STATUSES)})`),
    index('bookings_holding_scheduled_idx')
      .on(t.scheduledFor)
      .where(
        sql`${t.status} in ('payment_pending', 'confirmed', 'pandit_assigned', 'pandit_en_route', 'pandit_arrived', 'in_progress')`,
      ),
    index('bookings_location_gist_idx').using('gist', t.location),
    index('bookings_puja_type_idx').on(t.pujaTypeId),
    check('bookings_code_check', sql`${t.code} ~ '^TP-[A-Z0-9]{6}$'`),
    check('bookings_mode_check', sql`${t.mode} in (${inList(BOOKING_MODES)})`),
    check('bookings_status_check', sql`${t.status} in (${inList(BOOKING_STATUSES)})`),
    check('bookings_tier_check', sql`${t.tier} in (${inList(BOOKING_TIERS)})`),
    check('bookings_duration_check', sql`${t.durationMinutes} between 15 and 1440`),
    check('bookings_buffer_check', sql`${t.bufferMinutes} between 0 and 240`),
    check('bookings_total_check', sql`${t.totalPaise} >= 0`),
    check('bookings_language_check', sql`length(${t.language}) between 2 and 10`),
    check(
      'bookings_cancelled_by_check',
      sql`${t.cancelledBy} is null or ${t.cancelledBy} in (${inList(CANCELLED_BY)})`,
    ),
    check('bookings_quote_check', sql`jsonb_typeof(${t.quote}) = 'object'`),
    check(
      'bookings_lat_lng_check',
      sql`(${t.latitude} is null and ${t.longitude} is null) or (${t.latitude} is not null and ${t.longitude} is not null and ${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180)`,
    ),
    check(
      'bookings_offline_location_check',
      sql`${t.mode} = 'online' or ${t.latitude} is not null`,
    ),
    check(
      'bookings_pandit_active_check',
      sql`${t.status} not in (${inList(PANDIT_ACTIVE_STATUSES)}) or ${t.panditId} is not null`,
    ),
    check(
      'bookings_pandit_early_check',
      sql`${t.status} not in ('created', 'payment_pending', 'confirmed', 'failed') or ${t.panditId} is null`,
    ),
  ],
);

export const bookingEvents = pgTable(
  'booking_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    fromStatus: text('from_status').$type<BookingStatus>(),
    toStatus: text('to_status').$type<BookingStatus>().notNull(),
    event: text('event').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorRole: text('actor_role').$type<ActorRole>().notNull(),
    reason: text('reason'),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    idempotencyKey: text('idempotency_key'),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('booking_events_booking_idx').on(t.bookingId, t.id),
    uniqueIndex('booking_events_idempotency_key')
      .on(t.bookingId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check('booking_events_actor_role_check', sql`${t.actorRole} in (${inList(ACTOR_ROLES)})`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    provider: text('provider').$type<PaymentProviderName>().notNull(),
    providerOrderId: text('provider_order_id').notNull(),
    providerPaymentId: text('provider_payment_id'),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    status: text('status').$type<PaymentStatus>().notNull().default('created'),
    method: text('method'),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    raw: jsonb('raw').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payments_order_key').on(t.providerOrderId),
    uniqueIndex('payments_payment_key').on(t.providerPaymentId),
    index('payments_booking_idx').on(t.bookingId),
    uniqueIndex('payments_one_open_per_booking_key')
      .on(t.bookingId)
      .where(sql`${t.status} in ('created', 'authorized')`),
    check('payments_provider_check', sql`${t.provider} in (${inList(PAYMENT_PROVIDERS)})`),
    check('payments_status_check', sql`${t.status} in (${inList(PAYMENT_STATUSES)})`),
    check('payments_amount_check', sql`${t.amountPaise} > 0`),
    check('payments_currency_check', sql`${t.currency} = 'INR'`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'restrict' }),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    amountPaise: integer('amount_paise').notNull(),
    reason: text('reason'),
    status: text('status').$type<RefundStatus>().notNull().default('requested'),
    providerRefundId: text('provider_refund_id'),
    policySnapshot: jsonb('policy_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('refunds_idempotency_key').on(t.idempotencyKey),
    uniqueIndex('refunds_provider_refund_key').on(t.providerRefundId),
    index('refunds_booking_idx').on(t.bookingId),
    index('refunds_payment_idx').on(t.paymentId),
    check('refunds_amount_check', sql`${t.amountPaise} > 0`),
    check('refunds_status_check', sql`${t.status} in (${inList(REFUND_STATUSES)})`),
  ],
);

export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    eventId: text('event_id').primaryKey(),
    provider: text('provider').$type<PaymentProviderName>().notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    signatureOk: boolean('signature_ok').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    deadLetteredAt: timestamp('dead_lettered_at', { withTimezone: true }),
  },
  (t) => [
    index('payment_webhook_events_unprocessed_idx')
      .on(t.receivedAt)
      .where(sql`${t.processedAt} is null`),
    check(
      'payment_webhook_events_provider_check',
      sql`${t.provider} in (${inList(PAYMENT_PROVIDERS)})`,
    ),
  ],
);

export const invoiceCounters = pgTable('invoice_counters', {
  fiscalYear: text('fiscal_year').primaryKey(),
  lastNumber: integer('last_number').notNull().default(0),
});

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    storageKey: text('storage_key').notNull(),
    taxablePaise: integer('taxable_paise').notNull(),
    gstPaise: integer('gst_paise').notNull(),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    igstPaise: integer('igst_paise').notNull().default(0),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    /** The seller as printed on this invoice (0011); null for invoices issued before the column existed. */
    sellerSnapshot: jsonb('seller_snapshot').$type<SellerSnapshot>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('invoices_booking_key').on(t.bookingId),
    uniqueIndex('invoices_number_key').on(t.number),
  ],
);

/** Seller details as printed on a tax document (the shape stored in `seller_snapshot`). */
export interface SellerSnapshot {
  legalName: string;
  gstin: string;
  address: string;
  state: string;
}

export const creditNoteCounters = pgTable('credit_note_counters', {
  fiscalYear: text('fiscal_year').primaryKey(),
  lastNumber: integer('last_number').notNull().default(0),
});

/** GST credit notes (0011): one per processed refund of an invoiced booking. The cap trigger lives only in the migration. */
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => refunds.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    taxablePaise: integer('taxable_paise').notNull(),
    gstPaise: integer('gst_paise').notNull(),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    igstPaise: integer('igst_paise').notNull().default(0),
    supply: text('supply').$type<'intra' | 'inter'>().notNull(),
    storageKey: text('storage_key').notNull(),
    sellerSnapshot: jsonb('seller_snapshot').$type<SellerSnapshot>().notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('credit_notes_refund_key').on(t.refundId),
    uniqueIndex('credit_notes_number_key').on(t.number),
    index('credit_notes_invoice_idx').on(t.invoiceId),
    check('credit_notes_supply_check', sql`${t.supply} in ('intra', 'inter')`),
  ],
);

export const outbox = pgTable(
  'outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    index('outbox_pending_idx')
      .on(t.availableAt, t.id)
      .where(sql`${t.processedAt} is null`),
    uniqueIndex('outbox_dedupe_key')
      .on(t.topic, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
  ],
);

export const reconciliationRuns = pgTable(
  'reconciliation_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    windowFrom: timestamp('window_from', { withTimezone: true }).notNull(),
    windowTo: timestamp('window_to', { withTimezone: true }).notNull(),
    checked: integer('checked').notNull().default(0),
    mismatches: jsonb('mismatches').$type<unknown[]>().notNull().default([]),
    status: text('status').$type<ReconciliationStatus>().notNull().default('running'),
  },
  (t) => [
    index('reconciliation_runs_started_idx').on(t.startedAt.desc()),
    check(
      'reconciliation_runs_status_check',
      sql`${t.status} in (${inList(RECONCILIATION_STATUSES)})`,
    ),
  ],
);

export type BookingRow = typeof bookings.$inferSelect;
export type BookingEventRow = typeof bookingEvents.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;
export type PricingConfigRow = typeof pricingConfig.$inferSelect;
export type RefundPolicyRow = typeof refundPolicy.$inferSelect;
export type CityBandRow = typeof cityBands.$inferSelect;
export type FestivalSurgeRow = typeof festivalSurges.$inferSelect;
export type ShubhMuhuratRow = typeof shubhMuhurats.$inferSelect;

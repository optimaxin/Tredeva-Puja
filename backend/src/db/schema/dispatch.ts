import { sql } from 'drizzle-orm';
import {
  check,
  index,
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

/**
 * Phase 6a domain constants. The SQL checks in 0012_dispatch.sql mirror these lists.
 * (RLS and the widened staff_permissions check exist only in the migration.)
 */
export const DISPATCH_RUN_STATUSES = [
  'active',
  'assigned',
  'manual',
  'cancelled',
  'exhausted',
] as const;
export type DispatchRunStatus = (typeof DISPATCH_RUN_STATUSES)[number];
export const DISPATCH_RUN_SOURCES = ['confirmed', 'scheduled', 'admin', 'unassign'] as const;
export type DispatchRunSource = (typeof DISPATCH_RUN_SOURCES)[number];
export const DISPATCH_OFFER_STATUSES = [
  'offered',
  'accepted',
  'rejected',
  'expired',
  'cancelled',
  'failed',
] as const;
export type DispatchOfferStatus = (typeof DISPATCH_OFFER_STATUSES)[number];
export const OFFER_REJECT_REASONS = ['busy', 'too_far', 'personal', 'other'] as const;
export type OfferRejectReason = (typeof OFFER_REJECT_REASONS)[number];
export const NOTIFICATION_PRIORITIES = ['urgent', 'normal', 'low'] as const;
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];
export const NOTIFICATION_CHANNELS = ['inapp', 'push', 'email', 'whatsapp'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const DELIVERY_STATUSES = ['queued', 'sent', 'failed', 'skipped'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
/** Phase 12b: the WhatsApp Cloud API's own status for a sent message (webhook), ranked sent < delivered < read. */
export const PROVIDER_STATUSES = ['sent', 'delivered', 'read', 'failed'] as const;
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];
export const WHATSAPP_CONSENT_STATUSES = ['opted_in', 'opted_out'] as const;
export type WhatsappConsentStatus = (typeof WHATSAPP_CONSENT_STATUSES)[number];
export const WHATSAPP_CONSENT_SOURCES = ['app', 'whatsapp_reply', 'admin'] as const;
export type WhatsappConsentSource = (typeof WHATSAPP_CONSENT_SOURCES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** Ranked candidate as kept in `dispatch_runs.candidate_snapshot` (ids and numbers only, no PII). */
export interface CandidateSnapshotRow {
  panditId: string;
  score: number;
  distanceKm: number | null;
  jobsLast7d: number;
  rating: number;
}

export const dispatchRuns = pgTable(
  'dispatch_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    status: text('status').$type<DispatchRunStatus>().notNull().default('active'),
    source: text('source').$type<DispatchRunSource>().notNull().default('confirmed'),
    excludedPanditIds: uuid('excluded_pandit_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    candidateSnapshot: jsonb('candidate_snapshot')
      .$type<CandidateSnapshotRow[]>()
      .notNull()
      .default([]),
    finishReason: text('finish_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('dispatch_runs_one_active_key')
      .on(t.bookingId)
      .where(sql`${t.status} = 'active'`),
    index('dispatch_runs_booking_idx').on(t.bookingId, t.startedAt.desc()),
    index('dispatch_runs_status_idx').on(t.status, t.startedAt.desc()),
    check('dispatch_runs_status_check', sql`${t.status} in (${inList(DISPATCH_RUN_STATUSES)})`),
    check('dispatch_runs_source_check', sql`${t.source} in (${inList(DISPATCH_RUN_SOURCES)})`),
    check('dispatch_runs_snapshot_check', sql`jsonb_typeof(${t.candidateSnapshot}) = 'array'`),
    check('dispatch_runs_finished_check', sql`(${t.status} = 'active') = (${t.finishedAt} is null)`),
  ],
);

export const dispatchOffers = pgTable(
  'dispatch_offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => dispatchRuns.id, { onDelete: 'cascade' }),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    rank: smallint('rank').notNull(),
    status: text('status').$type<DispatchOfferStatus>().notNull().default('offered'),
    offeredAt: timestamp('offered_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    rejectReason: text('reject_reason').$type<OfferRejectReason>(),
    rejectNote: text('reject_note'),
  },
  (t) => [
    uniqueIndex('dispatch_offers_run_pandit_key').on(t.runId, t.panditId),
    uniqueIndex('dispatch_offers_one_open_key')
      .on(t.runId)
      .where(sql`${t.status} = 'offered'`),
    index('dispatch_offers_booking_idx').on(t.bookingId),
    index('dispatch_offers_pandit_idx').on(t.panditId, t.status, t.expiresAt),
    index('dispatch_offers_offered_at_idx').on(t.offeredAt, t.panditId), // 0023 (trust anomaly job)
    check('dispatch_offers_status_check', sql`${t.status} in (${inList(DISPATCH_OFFER_STATUSES)})`),
    check('dispatch_offers_rank_check', sql`${t.rank} between 1 and 50`),
    check('dispatch_offers_expiry_check', sql`${t.expiresAt} > ${t.offeredAt}`),
    check('dispatch_offers_responded_check', sql`(${t.status} = 'offered') = (${t.respondedAt} is null)`),
    check(
      'dispatch_offers_reject_reason_check',
      sql`${t.rejectReason} is null or ${t.rejectReason} in (${inList(OFFER_REJECT_REASONS)})`,
    ),
    check(
      'dispatch_offers_reject_note_check',
      sql`${t.rejectNote} is null or length(${t.rejectNote}) <= 200`,
    ),
  ],
);

export const bookingOtps = pgTable(
  'booking_otps',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    otpEnc: text('otp_enc').notNull(),
    otpHash: text('otp_hash').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    regeneratedAt: timestamp('regenerated_at', { withTimezone: true }),
  },
  (t) => [check('booking_otps_attempts_check', sql`${t.attempts} >= 0`)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    template: text('template').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    priority: text('priority').$type<NotificationPriority>().notNull().default('normal'),
    dedupeKey: text('dedupe_key'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notifications_user_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    index('notifications_unread_idx')
      .on(t.userId)
      .where(sql`${t.readAt} is null`),
    uniqueIndex('notifications_dedupe_key')
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    check(
      'notifications_priority_check',
      sql`${t.priority} in (${inList(NOTIFICATION_PRIORITIES)})`,
    ),
    check('notifications_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
    check('notifications_template_check', sql`length(${t.template}) between 1 and 60`),
  ],
);

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    channel: text('channel').$type<NotificationChannel>().notNull(),
    status: text('status').$type<DeliveryStatus>().notNull().default('queued'),
    error: text('error'),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
    providerMessageId: text('provider_message_id'),
    providerStatus: text('provider_status').$type<ProviderStatus>(),
    providerStatusAt: timestamp('provider_status_at', { withTimezone: true }),
  },
  (t) => [
    index('notification_deliveries_notification_idx').on(t.notificationId, t.channel),
    index('notification_deliveries_provider_message_idx')
      .on(t.providerMessageId)
      .where(sql`${t.providerMessageId} is not null`),
    check(
      'notification_deliveries_provider_status_check',
      sql`${t.providerStatus} is null or ${t.providerStatus} in (${inList(PROVIDER_STATUSES)})`,
    ),
    check(
      'notification_deliveries_channel_check',
      sql`${t.channel} in (${inList(NOTIFICATION_CHANNELS)})`,
    ),
    check(
      'notification_deliveries_status_check',
      sql`${t.status} in (${inList(DELIVERY_STATUSES)})`,
    ),
  ],
);

export const PUSH_PLATFORMS = ['web', 'android', 'ios'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

export const pushTokens = pgTable(
  'push_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    platform: text('platform').$type<PushPlatform>().notNull().default('web'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('push_tokens_token_key').on(t.token),
    index('push_tokens_user_idx').on(t.userId),
    check('push_tokens_platform_check', sql`${t.platform} in ('web', 'android', 'ios')`),
    check('push_tokens_token_check', sql`length(${t.token}) between 20 and 4096`),
  ],
);

/** Current WhatsApp consent, one row per user. Nothing is sent without `opted_in`. */
export const whatsappConsents = pgTable(
  'whatsapp_consents',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<WhatsappConsentStatus>().notNull(),
    source: text('source').$type<WhatsappConsentSource>().notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'whatsapp_consents_status_check',
      sql`${t.status} in (${inList(WHATSAPP_CONSENT_STATUSES)})`,
    ),
    check(
      'whatsapp_consents_source_check',
      sql`${t.source} in (${inList(WHATSAPP_CONSENT_SOURCES)})`,
    ),
  ],
);

/** Append-only history of every opt-in / opt-out. */
export const whatsappConsentEvents = pgTable(
  'whatsapp_consent_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<WhatsappConsentStatus>().notNull(),
    source: text('source').$type<WhatsappConsentSource>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('whatsapp_consent_events_user_idx').on(t.userId, t.createdAt.desc()),
    check(
      'whatsapp_consent_events_status_check',
      sql`${t.status} in (${inList(WHATSAPP_CONSENT_STATUSES)})`,
    ),
    check(
      'whatsapp_consent_events_source_check',
      sql`${t.source} in (${inList(WHATSAPP_CONSENT_SOURCES)})`,
    ),
  ],
);

export type DispatchRunRow = typeof dispatchRuns.$inferSelect;
export type DispatchOfferRow = typeof dispatchOffers.$inferSelect;
export type BookingOtpRow = typeof bookingOtps.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type NotificationDeliveryRow = typeof notificationDeliveries.$inferSelect;
export type PushTokenRow = typeof pushTokens.$inferSelect;
export type WhatsappConsentRow = typeof whatsappConsents.$inferSelect;

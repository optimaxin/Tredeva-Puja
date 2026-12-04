import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { panditProfiles } from './pandits.js';
import { users } from './users.js';

/**
 * Phase 6b domain constants. The SQL check constraints in 0013_realtime.sql mirror these lists.
 */
export const CHAT_SENDER_ROLES = ['customer', 'pandit'] as const;
export type ChatSenderRole = (typeof CHAT_SENDER_ROLES)[number];
export const TRUST_FLAG_KINDS = ['contact_sharing', 'review_call', 'anomaly', 'mystery_shop'] as const;
export type TrustFlagKind = (typeof TRUST_FLAG_KINDS)[number];
export const TRUST_SEVERITIES = ['normal', 'high'] as const;
export type TrustSeverity = (typeof TRUST_SEVERITIES)[number];
export const TRUST_FLAG_STATUSES = ['open', 'reviewed', 'dismissed'] as const;
export type TrustFlagStatus = (typeof TRUST_FLAG_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    senderRole: text('sender_role').$type<ChatSenderRole>().notNull(),
    bodyEnc: text('body_enc'),
    maskedBody: text('masked_body'),
    flagged: boolean('flagged').notNull().default(false),
    clientId: text('client_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
  },
  (t) => [
    index('chat_messages_booking_idx').on(t.bookingId, t.createdAt, t.id),
    index('chat_messages_sender_idx').on(t.senderId),
    uniqueIndex('chat_messages_client_key')
      .on(t.bookingId, t.senderId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    check('chat_messages_sender_role_check', sql`${t.senderRole} in (${inList(CHAT_SENDER_ROLES)})`),
    check(
      'chat_messages_client_id_check',
      sql`${t.clientId} is null or length(${t.clientId}) between 1 and 80`,
    ),
    check(
      'chat_messages_purged_check',
      sql`${t.purgedAt} is null or (${t.bodyEnc} is null and ${t.maskedBody} is null)`,
    ),
    check(
      'chat_messages_live_body_check',
      sql`${t.purgedAt} is not null or ${t.bodyEnc} is not null`,
    ),
  ],
);

export const trustFlags = pgTable(
  'trust_flags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Null for anomaly flags (about a pandit, not a booking) and review-call flags without a booking (0023). */
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    messageId: uuid('message_id').references(() => chatMessages.id, { onDelete: 'set null' }),
    /** The pandit the flag is about (0023); null for chat contact-sharing flags. */
    subjectPanditId: uuid('subject_pandit_id').references(() => panditProfiles.id, { onDelete: 'restrict' }),
    /** Idempotency key: unique per kind when not null (0023). */
    dedupeKey: text('dedupe_key'),
    kind: text('kind').$type<TrustFlagKind>().notNull().default('contact_sharing'),
    severity: text('severity').$type<TrustSeverity>().notNull().default('normal'),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').$type<TrustFlagStatus>().notNull().default('open'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('trust_flags_message_kind_key')
      .on(t.messageId, t.kind)
      .where(sql`${t.messageId} is not null`),
    index('trust_flags_queue_idx').on(t.status, t.createdAt.desc(), t.id.desc()),
    index('trust_flags_booking_user_idx').on(t.bookingId, t.userId),
    uniqueIndex('trust_flags_kind_dedupe_key')
      .on(t.kind, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    index('trust_flags_subject_pandit_idx')
      .on(t.subjectPanditId)
      .where(sql`${t.subjectPanditId} is not null`),
    index('trust_flags_kind_queue_idx').on(t.kind, t.createdAt.desc(), t.id.desc()),
    check(
      'trust_flags_booking_check',
      sql`${t.bookingId} is not null or ${t.kind} in ('review_call', 'anomaly', 'mystery_shop')`,
    ),
    check('trust_flags_dedupe_check', sql`${t.dedupeKey} is null or length(${t.dedupeKey}) between 1 and 200`),
    index('trust_flags_user_idx').on(t.userId),
    index('trust_flags_reviewed_by_idx')
      .on(t.reviewedBy)
      .where(sql`${t.reviewedBy} is not null`),
    check('trust_flags_kind_check', sql`${t.kind} in (${inList(TRUST_FLAG_KINDS)})`),
    check('trust_flags_severity_check', sql`${t.severity} in (${inList(TRUST_SEVERITIES)})`),
    check('trust_flags_status_check', sql`${t.status} in (${inList(TRUST_FLAG_STATUSES)})`),
    check('trust_flags_evidence_check', sql`jsonb_typeof(${t.evidence}) = 'object'`),
    check('trust_flags_review_check', sql`(${t.status} = 'open') = (${t.reviewedAt} is null)`),
    check(
      'trust_flags_note_check',
      sql`${t.reviewNote} is null or length(${t.reviewNote}) <= 500`,
    ),
  ],
);

export const bookingTrackingSummary = pgTable(
  'booking_tracking_summary',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    distanceM: integer('distance_m').notNull(),
    durationS: integer('duration_s').notNull(),
    pingCount: integer('ping_count').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check(
      'booking_tracking_summary_nonneg_check',
      sql`${t.distanceM} >= 0 and ${t.durationS} >= 0 and ${t.pingCount} >= 0`,
    ),
    check('booking_tracking_summary_range_check', sql`${t.endedAt} >= ${t.startedAt}`),
  ],
);

export const callSessions = pgTable(
  'call_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('call_sessions_booking_idx').on(t.bookingId, t.issuedAt),
    index('call_sessions_user_idx').on(t.userId),
    check('call_sessions_expiry_check', sql`${t.expiresAt} > ${t.issuedAt}`),
  ],
);

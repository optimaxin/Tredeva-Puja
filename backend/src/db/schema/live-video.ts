import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { users } from './users.js';

/**
 * Phase 8a domain constants. The SQL check constraints in 0016_live_video.sql mirror these lists.
 * (The online-booking / room-name insert trigger, the consent-immutability trigger, the 20-checks cap trigger and the
 * append-only triggers exist only in the migration.)
 */
export const LIVE_STATES = ['scheduled', 'open', 'live', 'ended', 'failed'] as const;
export type LiveState = (typeof LIVE_STATES)[number];
export const RECORDING_STATES = [
  'none',
  'starting',
  'recording',
  'processing',
  'ready',
  'failed',
  'deleted',
] as const;
export type RecordingState = (typeof RECORDING_STATES)[number];
export const NETWORK_VERDICTS = ['good', 'audio_only', 'poor'] as const;
export type NetworkVerdict = (typeof NETWORK_VERDICTS)[number];
export const LIVE_EVENT_KINDS = [
  'room_opened',
  'room_open_failed',
  'token_issued',
  'participant_joined',
  'participant_left',
  'live_started',
  'room_finished',
  'recording_consent_granted',
  'recording_consent_withdrawn',
  'recording_starting',
  'recording_started',
  'recording_ready',
  'recording_failed',
  'recording_skipped',
  'recording_deleted',
  'recording_expired',
] as const;
export type LiveEventKind = (typeof LIVE_EVENT_KINDS)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const liveSessions = pgTable(
  'live_sessions',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    room: text('room').notNull(),
    state: text('state').$type<LiveState>().notNull().default('scheduled'),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    customerJoinedAt: timestamp('customer_joined_at', { withTimezone: true }),
    panditJoinedAt: timestamp('pandit_joined_at', { withTimezone: true }),
    recordingConsentAt: timestamp('recording_consent_at', { withTimezone: true }),
    recordingConsentBy: uuid('recording_consent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    panditRecordingConsentAt: timestamp('pandit_recording_consent_at', { withTimezone: true }),
    panditRecordingConsentBy: uuid('pandit_recording_consent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    recordingState: text('recording_state').$type<RecordingState>().notNull().default('none'),
    egressId: text('egress_id'),
    recordingKey: text('recording_key'),
    recordingDurationSeconds: integer('recording_duration_seconds'),
    recordingExpiresAt: timestamp('recording_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('live_sessions_state_idx').on(t.state, t.createdAt.desc()),
    index('live_sessions_recording_expiry_idx')
      .on(t.recordingExpiresAt)
      .where(sql`${t.recordingState} = 'ready'`),
    index('live_sessions_consent_by_idx')
      .on(t.recordingConsentBy)
      .where(sql`${t.recordingConsentBy} is not null`),
    index('live_sessions_pandit_consent_by_idx')
      .on(t.panditRecordingConsentBy)
      .where(sql`${t.panditRecordingConsentBy} is not null`),
    check(
      'live_sessions_room_check',
      sql`${t.room} ~ '^booking-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    ),
    check('live_sessions_state_check', sql`${t.state} in (${inList(LIVE_STATES)})`),
    check(
      'live_sessions_opened_check',
      sql`${t.state} not in ('open', 'live') or ${t.openedAt} is not null`,
    ),
    check(
      'live_sessions_started_check',
      sql`${t.state} not in ('live') or ${t.startedAt} is not null`,
    ),
    check('live_sessions_ended_check', sql`(${t.state} = 'ended') = (${t.endedAt} is not null)`),
    check(
      'live_sessions_recording_state_check',
      sql`${t.recordingState} in (${inList(RECORDING_STATES)})`,
    ),
    check(
      'live_sessions_customer_consent_check',
      sql`(${t.recordingConsentAt} is null) = (${t.recordingConsentBy} is null)`,
    ),
    check(
      'live_sessions_recording_consent_check',
      sql`${t.recordingState} in ('none', 'failed', 'deleted') or (${t.recordingConsentAt} is not null and ${t.panditRecordingConsentAt} is not null)`,
    ),
    check(
      'live_sessions_egress_check',
      sql`${t.recordingState} not in ('recording', 'processing', 'ready') or ${t.egressId} is not null`,
    ),
    check(
      'live_sessions_key_check',
      sql`(${t.recordingState} <> 'ready' or ${t.recordingKey} is not null) and (${t.recordingState} <> 'none' or ${t.recordingKey} is null) and (${t.recordingKey} is null or length(${t.recordingKey}) between 1 and 300)`,
    ),
    check(
      'live_sessions_expiry_check',
      sql`${t.recordingState} <> 'ready' or ${t.recordingExpiresAt} is not null`,
    ),
    check(
      'live_sessions_duration_check',
      sql`${t.recordingDurationSeconds} is null or ${t.recordingDurationSeconds} between 0 and 86400`,
    ),
  ],
);

export const liveNetworkChecks = pgTable(
  'live_network_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    downKbps: integer('down_kbps').notNull(),
    upKbps: integer('up_kbps').notNull(),
    rttMs: integer('rtt_ms').notNull(),
    verdict: text('verdict').$type<NetworkVerdict>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('live_network_checks_booking_idx').on(t.bookingId, t.createdAt.desc()),
    index('live_network_checks_user_idx').on(t.userId),
    check('live_network_checks_down_check', sql`${t.downKbps} between 0 and 1000000`),
    check('live_network_checks_up_check', sql`${t.upKbps} between 0 and 1000000`),
    check('live_network_checks_rtt_check', sql`${t.rttMs} between 0 and 60000`),
    check('live_network_checks_verdict_check', sql`${t.verdict} in (${inList(NETWORK_VERDICTS)})`),
  ],
);

export const liveSessionEvents = pgTable(
  'live_session_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<LiveEventKind>().notNull(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    eventKey: text('event_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('live_session_events_booking_idx').on(t.bookingId, t.id),
    uniqueIndex('live_session_events_key_unique')
      .on(t.bookingId, t.eventKey)
      .where(sql`${t.eventKey} is not null`),
    index('live_session_events_actor_idx')
      .on(t.actorId)
      .where(sql`${t.actorId} is not null`),
    check('live_session_events_kind_check', sql`${t.kind} in (${inList(LIVE_EVENT_KINDS)})`),
    check('live_session_events_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
    check(
      'live_session_events_key_check',
      sql`${t.eventKey} is null or length(${t.eventKey}) between 1 and 200`,
    ),
  ],
);

export type LiveSessionRow = typeof liveSessions.$inferSelect;
export type LiveNetworkCheckRow = typeof liveNetworkChecks.$inferSelect;
export type LiveSessionEventRow = typeof liveSessionEvents.$inferSelect;

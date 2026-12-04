import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { users } from './users.js';

export const MASKED_CALL_STATUSES = [
  'requested',
  'in_progress',
  'completed',
  'failed',
  'busy',
  'no_answer',
  'canceled',
] as const;
export type MaskedCallStatus = (typeof MASKED_CALL_STATUSES)[number];
const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** Phase 12d: one row per bridged (masked) PSTN call. 0028_masked_calls.sql mirrors it. Never stores a phone number. */
export const maskedCalls = pgTable(
  'masked_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    initiatorUserId: uuid('initiator_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    initiatorParty: text('initiator_party').$type<'customer' | 'pandit'>().notNull(),
    provider: text('provider').$type<'exotel'>().notNull(),
    providerCallId: text('provider_call_id'),
    status: text('status').$type<MaskedCallStatus>().notNull().default('requested'),
    durationSeconds: integer('duration_seconds'),
    failureReason: text('failure_reason'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    index('masked_calls_booking_idx').on(t.bookingId, t.requestedAt),
    index('masked_calls_user_idx').on(t.initiatorUserId, t.requestedAt),
    uniqueIndex('masked_calls_provider_call_key')
      .on(t.provider, t.providerCallId)
      .where(sql`${t.providerCallId} is not null`),
    check('masked_calls_status_check', sql`${t.status} in (${inList(MASKED_CALL_STATUSES)})`),
  ],
);
export type MaskedCallRow = typeof maskedCalls.$inferSelect;

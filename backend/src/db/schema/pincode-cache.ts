import { sql } from 'drizzle-orm';
import { check, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const PINCODE_SOURCES = ['indiapost', 'aws'] as const;
export type PincodeSource = (typeof PINCODE_SOURCES)[number];

/** Public postal data for a PIN code (no PII). Mirrors infra/supabase/migrations/0003_pincode_cache.sql. */
export const pincodeCache = pgTable(
  'pincode_cache',
  {
    pincode: text('pincode').primaryKey(),
    state: text('state'),
    district: text('district'),
    places: jsonb('places').$type<string[]>().notNull().default([]),
    source: text('source').$type<PincodeSource>().notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('pincode_cache_pincode_check', sql`${t.pincode} ~ '^[1-9][0-9]{5}$'`),
    check(
      'pincode_cache_source_check',
      sql`${t.source} in (${sql.raw(PINCODE_SOURCES.map((s) => `'${s}'`).join(', '))})`,
    ),
  ],
);

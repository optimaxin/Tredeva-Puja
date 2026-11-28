import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { INDIA_STATES } from '../../common/geo/india-states.js';
import { users } from './users.js';

/** Same pattern as SELLER_GSTIN in env.schema.ts (15 characters, GSTIN shape). */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * The seller of record printed on GST invoices and credit notes (0011_seller_credit_notes.sql). A singleton: `id = 1`;
 * no row means "not configured". Managed in the admin panel (`settings.manage`); the SELLER_* env vars are only an
 * optional dev fallback.
 */
export const sellerProfile = pgTable(
  'seller_profile',
  {
    id: smallint('id').primaryKey().default(1),
    legalName: text('legal_name').notNull(),
    gstin: text('gstin').notNull(),
    address: text('address').notNull(),
    state: text('state').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('seller_profile_singleton_check', sql`${t.id} = 1`),
    check(
      'seller_profile_state_check',
      sql`${t.state} in (${sql.raw(INDIA_STATES.map((s) => `'${s}'`).join(', '))})`,
    ),
  ],
);

export type SellerProfileRow = typeof sellerProfile.$inferSelect;

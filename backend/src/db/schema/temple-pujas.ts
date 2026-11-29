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
import { pujaTypes } from './catalog.js';
import { temples, type TransferStatus } from './temples.js';
import { users } from './users.js';

/**
 * Phase 7b: temple pujas, their dated slots and the bookings (docs/PHASE7_CONTRACT.md, decisions 9 and 10).
 * 0015_temple_pujas.sql mirrors it (checks, partial indexes, RLS live in the migration).
 */
export const VIEWING_MODES = ['live', 'in_person', 'recording'] as const;
export type ViewingMode = (typeof VIEWING_MODES)[number];
export const SLOT_STATUSES = ['open', 'closed', 'cancelled'] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];
export const TEMPLE_BOOKING_STATUSES = [
  'held',
  'confirmed',
  'cancelled',
  'refunded',
  'expired',
] as const;
export type TempleBookingStatus = (typeof TEMPLE_BOOKING_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const templePujas = pgTable(
  'temple_pujas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'cascade' }),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'restrict' }),
    /** Copied from the catalog puja type when the temple puja is created (or its type changes). */
    name: text('name').notNull(),
    nameHi: text('name_hi'),
    description: text('description'),
    descriptionHi: text('description_hi'),
    pricePaise: integer('price_paise').notNull(),
    viewingModes: text('viewing_modes').array().notNull(),
    capacity: integer('capacity').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('temple_pujas_temple_type_key').on(t.templeId, t.pujaTypeId),
    index('temple_pujas_type_idx').on(t.pujaTypeId),
    check('temple_pujas_price_check', sql`${t.pricePaise} >= 100`),
    check('temple_pujas_capacity_check', sql`${t.capacity} between 1 and 100000`),
  ],
);
export type TemplePujaRow = typeof templePujas.$inferSelect;

export const templePujaSlots = pgTable(
  'temple_puja_slots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templePujaId: uuid('temple_puja_id')
      .notNull()
      .references(() => templePujas.id, { onDelete: 'restrict' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    capacity: integer('capacity').notNull(),
    /** Seats taken: held + confirmed. Only ever changed by a guarded UPDATE, never above `capacity` (also a CHECK). */
    booked: integer('booked').notNull().default(0),
    /** Normalised embed URL (decision 10). NEVER in a public response. */
    streamUrl: text('stream_url'),
    recordingUrl: text('recording_url'),
    status: text('status').$type<SlotStatus>().notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('temple_puja_slots_puja_idx').on(t.templePujaId, t.startsAt),
    check('temple_puja_slots_status_check', sql`${t.status} in (${inList(SLOT_STATUSES)})`),
    check('temple_puja_slots_capacity_check', sql`${t.capacity} between 1 and 100000`),
    check('temple_puja_slots_booked_check', sql`${t.booked} >= 0 and ${t.booked} <= ${t.capacity}`),
    check('temple_puja_slots_window_check', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);
export type TemplePujaSlotRow = typeof templePujaSlots.$inferSelect;

export const templePujaBookings = pgTable(
  'temple_puja_bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reference: text('reference').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'restrict' }),
    templePujaId: uuid('temple_puja_id')
      .notNull()
      .references(() => templePujas.id, { onDelete: 'restrict' }),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => templePujaSlots.id, { onDelete: 'restrict' }),
    viewingMode: text('viewing_mode').$type<ViewingMode>().notNull(),
    // Snapshots: later temple / puja edits never change a booking or a receipt.
    templeSlug: text('temple_slug').notNull(),
    templeName: text('temple_name').notNull(),
    templeNameHi: text('temple_name_hi'),
    templeCity: text('temple_city').notNull(),
    templeLegalName: text('temple_legal_name').notNull(),
    pujaName: text('puja_name').notNull(),
    pujaNameHi: text('puja_name_hi'),
    devoteeName: text('devotee_name'),
    sankalpNames: text('sankalp_names'),
    pricePaise: integer('price_paise').notNull(),
    commissionBps: integer('commission_bps').notNull(),
    commissionPaise: integer('commission_paise').notNull(),
    status: text('status').$type<TempleBookingStatus>().notNull().default('held'),
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    // The payment: all null until `pay` creates the order.
    provider: text('provider').$type<'razorpay' | 'fake'>(),
    providerOrderId: text('provider_order_id'),
    providerPaymentId: text('provider_payment_id'),
    method: text('method'),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    // The Route transfer: price minus commission (CHECK), the recipient account snapshotted when the order is created.
    transferAccountId: text('transfer_account_id'),
    transferId: text('transfer_id'),
    transferPaise: integer('transfer_paise').notNull(),
    transferStatus: text('transfer_status').$type<TransferStatus>().notNull().default('pending'),
    transferError: text('transfer_error'),
    transferReversedPaise: integer('transfer_reversed_paise').notNull().default(0),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    // Admin cancel / refund (reverse the transfer first, then refund the payment).
    cancelReason: text('cancel_reason'),
    refundedPaise: integer('refunded_paise').notNull().default(0),
    refundReason: text('refund_reason'),
    refundProviderId: text('refund_provider_id'),
    refundError: text('refund_error'),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundedBy: uuid('refunded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('temple_puja_bookings_reference_key').on(t.reference),
    uniqueIndex('temple_puja_bookings_order_key').on(t.providerOrderId),
    uniqueIndex('temple_puja_bookings_payment_key').on(t.providerPaymentId),
    uniqueIndex('temple_puja_bookings_transfer_key').on(t.transferId),
    index('temple_puja_bookings_user_idx').on(t.userId, t.createdAt.desc()),
    index('temple_puja_bookings_slot_idx').on(t.slotId, t.status),
    index('temple_puja_bookings_temple_idx').on(t.templeId, t.capturedAt),
    check(
      'temple_puja_bookings_status_check',
      sql`${t.status} in (${inList(TEMPLE_BOOKING_STATUSES)})`,
    ),
    check('temple_puja_bookings_mode_check', sql`${t.viewingMode} in (${inList(VIEWING_MODES)})`),
    check(
      'temple_puja_bookings_transfer_check',
      sql`${t.transferPaise} = ${t.pricePaise} - ${t.commissionPaise}`,
    ),
  ],
);
export type TemplePujaBookingRow = typeof templePujaBookings.$inferSelect;

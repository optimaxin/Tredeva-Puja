import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  bigint,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { panditProfiles } from './pandits.js';
import { users } from './users.js';

/**
 * Samagri (docs/PHASE9_CONTRACT.md, 9e). 0025_samagri.sql mirrors it (checks, the append-only trigger, the partial unique
 * index, RLS and the `puja_types.samagri_kit_id` FK live in the migration).
 */
export const KIT_STATUSES = ['draft', 'active', 'retired'] as const;
export type KitStatus = (typeof KIT_STATUSES)[number];
export const KIT_UNIT_STATUSES = ['issued', 'picked_up', 'used', 'void'] as const;
export type KitUnitStatus = (typeof KIT_UNIT_STATUSES)[number];
export const STOCK_MOVEMENT_REASONS = ['receive', 'issue', 'adjust', 'void'] as const;
export type StockMovementReason = (typeof STOCK_MOVEMENT_REASONS)[number];

export interface KitItem {
  nameEn: string;
  nameHi: string;
  qty: number;
  unit: string;
}

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const samagriKits = pgTable(
  'samagri_kits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sku: text('sku').notNull(),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    items: jsonb('items').$type<KitItem[]>().notNull().default([]),
    pricePaise: integer('price_paise'),
    status: text('status').$type<KitStatus>().notNull().default('draft'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('samagri_kits_sku_key').on(t.sku),
    check('samagri_kits_status_check', sql`${t.status} in (${inList(KIT_STATUSES)})`),
    check('samagri_kits_price_check', sql`${t.pricePaise} is null or ${t.pricePaise} >= 0`),
  ],
);

export const pickupPoints = pgTable(
  'pickup_points',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    pincode: text('pincode').notNull(),
    address: text('address').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('pickup_points_city_idx').on(t.city, t.name)],
);

export const kitStock = pgTable(
  'kit_stock',
  {
    kitId: uuid('kit_id')
      .notNull()
      .references(() => samagriKits.id, { onDelete: 'restrict' }),
    pickupPointId: uuid('pickup_point_id')
      .notNull()
      .references(() => pickupPoints.id, { onDelete: 'restrict' }),
    onHand: integer('on_hand').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.kitId, t.pickupPointId] }),
    check('kit_stock_on_hand_check', sql`${t.onHand} >= 0`),
    index('kit_stock_point_idx').on(t.pickupPointId),
  ],
);

export const kitStockMovements = pgTable(
  'kit_stock_movements',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kitId: uuid('kit_id')
      .notNull()
      .references(() => samagriKits.id, { onDelete: 'restrict' }),
    pickupPointId: uuid('pickup_point_id')
      .notNull()
      .references(() => pickupPoints.id, { onDelete: 'restrict' }),
    delta: integer('delta').notNull(),
    reason: text('reason').$type<StockMovementReason>().notNull(),
    unitId: uuid('unit_id'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'kit_stock_movements_reason_check',
      sql`${t.reason} in (${inList(STOCK_MOVEMENT_REASONS)})`,
    ),
    check('kit_stock_movements_delta_check', sql`${t.delta} <> 0`),
    index('kit_stock_movements_kit_idx').on(t.kitId, t.pickupPointId, t.id),
  ],
);

export const kitUnits = pgTable(
  'kit_units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    signature: text('signature').notNull(),
    kitId: uuid('kit_id')
      .notNull()
      .references(() => samagriKits.id, { onDelete: 'restrict' }),
    pickupPointId: uuid('pickup_point_id')
      .notNull()
      .references(() => pickupPoints.id, { onDelete: 'restrict' }),
    status: text('status').$type<KitUnitStatus>().notNull().default('issued'),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
    pickedUpByPanditId: uuid('picked_up_by_pandit_id').references(() => panditProfiles.id, {
      onDelete: 'set null',
    }),
    pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
    issuedBy: uuid('issued_by').references(() => users.id, { onDelete: 'set null' }),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidReason: text('void_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('kit_units_code_key').on(t.code),
    check('kit_units_status_check', sql`${t.status} in (${inList(KIT_UNIT_STATUSES)})`),
    index('kit_units_kit_status_idx').on(t.kitId, t.pickupPointId, t.status),
    uniqueIndex('kit_units_booking_key')
      .on(t.bookingId)
      .where(sql`${t.bookingId} is not null`),
  ],
);

// The FK from puja_types.samagri_kit_id lives in the migration only (catalog.ts is untouched; the column stays a plain uuid).

export type SamagriKitRow = typeof samagriKits.$inferSelect;
export type PickupPointRow = typeof pickupPoints.$inferSelect;
export type KitStockRow = typeof kitStock.$inferSelect;
export type KitUnitRow = typeof kitUnits.$inferSelect;

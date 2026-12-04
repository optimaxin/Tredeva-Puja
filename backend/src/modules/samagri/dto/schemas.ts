import { z } from 'zod';
import { INDIA_STATES } from '../../../common/geo/india-states.js';
import { KIT_STATUSES, KIT_UNIT_STATUSES } from '../../../db/schema/samagri.js';
import { MAX_ISSUE_UNITS, MAX_STOCK_DELTA, SAMAGRI_MAX_LIMIT } from '../constants.js';

export const idParamSchema = z.uuid();
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);

const page = {
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(SAMAGRI_MAX_LIMIT).optional(),
};

// ----------------------------------------------------------------------------- kits
export const kitItemSchema = z.strictObject({
  nameEn: text(120),
  nameHi: text(120),
  qty: z.number().int().min(1).max(1000),
  unit: text(24),
});
const itemsSchema = z.array(kitItemSchema).max(100);
const priceSchema = z.number().int().min(0).max(100_000_000);

export const createKitSchema = z.strictObject({
  sku: text(40),
  nameEn: text(120),
  nameHi: text(120),
  items: itemsSchema.default([]),
  pricePaise: priceSchema.nullable().default(null),
});
export type CreateKitBody = z.infer<typeof createKitSchema>;

export const updateKitSchema = z
  .strictObject({
    sku: text(40),
    nameEn: text(120),
    nameHi: text(120),
    items: itemsSchema,
    pricePaise: priceSchema.nullable(),
    status: z.enum(KIT_STATUSES),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type UpdateKitBody = z.infer<typeof updateKitSchema>;

export const kitQuerySchema = z.strictObject({
  status: z.enum(KIT_STATUSES).optional(),
  ...page,
});
export type KitQueryInput = z.infer<typeof kitQuerySchema>;

export const linkPujaSchema = z.strictObject({ kitId: z.uuid().nullable() });
export type LinkPujaBody = z.infer<typeof linkPujaSchema>;

// ----------------------------------------------------------------------------- pickup points
const stateSchema = z.enum(INDIA_STATES as unknown as [string, ...string[]]);
const pincode = z.string().regex(/^[1-9][0-9]{5}$/);
export const createPickupPointSchema = z.strictObject({
  name: text(120),
  city: text(80),
  state: stateSchema,
  pincode,
  address: text(500),
  active: z.boolean().default(true),
});
export type CreatePickupPointBody = z.infer<typeof createPickupPointSchema>;
export const updatePickupPointSchema = z
  .strictObject({
    name: text(120),
    city: text(80),
    state: stateSchema,
    pincode,
    address: text(500),
    active: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type UpdatePickupPointBody = z.infer<typeof updatePickupPointSchema>;
export const pickupPointQuerySchema = z.strictObject({
  active: z.enum(['true', 'false']).optional(),
  ...page,
});
export type PickupPointQueryInput = z.infer<typeof pickupPointQuerySchema>;

// ----------------------------------------------------------------------------- stock
export const receiveStockSchema = z.strictObject({
  kitId: z.uuid(),
  pickupPointId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_STOCK_DELTA),
  note: text(500).optional(),
});
export type ReceiveStockBody = z.infer<typeof receiveStockSchema>;
export const adjustStockSchema = z.strictObject({
  kitId: z.uuid(),
  pickupPointId: z.uuid(),
  delta: z
    .number()
    .int()
    .min(-MAX_STOCK_DELTA)
    .max(MAX_STOCK_DELTA)
    .refine((v) => v !== 0, 'delta must not be 0'),
  note: text(500),
});
export type AdjustStockBody = z.infer<typeof adjustStockSchema>;
export const stockQuerySchema = z.strictObject({
  kitId: z.uuid().optional(),
  pickupPointId: z.uuid().optional(),
});
export type StockQueryInput = z.infer<typeof stockQuerySchema>;

// ----------------------------------------------------------------------------- units
export const issueUnitsSchema = z.strictObject({
  kitId: z.uuid(),
  pickupPointId: z.uuid(),
  count: z.number().int().min(1).max(MAX_ISSUE_UNITS),
});
export type IssueUnitsBody = z.infer<typeof issueUnitsSchema>;
export const voidUnitSchema = z.strictObject({ reason: text(500, 3) });
export type VoidUnitBody = z.infer<typeof voidUnitSchema>;
export const unitQuerySchema = z.strictObject({
  kitId: z.uuid().optional(),
  pickupPointId: z.uuid().optional(),
  status: z.enum(KIT_UNIT_STATUSES).optional(),
  ...page,
});
export type UnitQueryInput = z.infer<typeof unitQuerySchema>;

// ----------------------------------------------------------------------------- pandit scan
export const scanSchema = z.strictObject({
  payload: z.string().trim().min(1).max(200),
  bookingId: z.uuid(),
});
export type ScanBody = z.infer<typeof scanSchema>;

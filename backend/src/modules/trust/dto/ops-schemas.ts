import { z } from 'zod';
import {
  MYSTERY_SHOP_OUTCOMES,
  MYSTERY_SHOP_STATUSES,
  PENALTY_KINDS,
  PENALTY_STATUSES,
} from '../../../db/schema/trust-v1.js';

const cursor = z.string().max(400).optional();
const limit = z.coerce.number().int().min(1).max(50).default(20);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const idSchema = z.uuid();

// ------------------------------------------------------------------ rules
export const trustRulesBodySchema = z.strictObject({
  rejectWindowDays: z.number().int().min(1).max(90),
  rejectMinOffers: z.number().int().min(1).max(1000),
  rejectRatioBps: z.number().int().min(1).max(10000),
  repeatMinCompleted: z.number().int().min(1).max(100),
  repeatWindowDays: z.number().int().min(1).max(730),
  repeatGapDays: z.number().int().min(1).max(365),
  penaltyWindowDays: z.number().int().min(1).max(730),
  penaltyStep1Paise: z.number().int().min(0).max(100_000_000),
  penaltyStep2Paise: z.number().int().min(0).max(100_000_000),
});
export type TrustRulesBody = z.infer<typeof trustRulesBodySchema>;

export const trustRulesViewSchema = trustRulesBodySchema.extend({
  version: z.number().int(),
  isPlaceholder: z.boolean(),
  createdBy: z.uuid().nullable(),
  createdAt: z.string(),
});
export type TrustRulesView = z.infer<typeof trustRulesViewSchema>;

// -------------------------------------------------------------- anomalies
export const anomalyRunSchema = z.object({
  day: day,
  onlineRejecting: z.object({ found: z.number().int(), created: z.number().int() }),
  repeatThenDrop: z.object({ found: z.number().int(), created: z.number().int() }),
});
export type AnomalyRunResult = z.infer<typeof anomalyRunSchema>;

// ---------------------------------------------------------- mystery shops
export const createShopSchema = z.strictObject({
  panditId: z.uuid(),
  bookingId: z.uuid().optional(),
  shopperUserId: z.uuid(),
  dueDate: day,
  checklist: z.string().trim().min(1).max(2000),
});
export type CreateShopBody = z.infer<typeof createShopSchema>;

export const shopOutcomeSchema = z.strictObject({
  outcome: z.enum(MYSTERY_SHOP_OUTCOMES),
  notes: z.string().trim().min(1).max(1000).optional(),
});
export type ShopOutcomeBody = z.infer<typeof shopOutcomeSchema>;

export const shopListQuerySchema = z.strictObject({
  status: z.enum(MYSTERY_SHOP_STATUSES).optional(),
  shopper: z.uuid().optional(),
  pandit: z.uuid().optional(),
  cursor,
  limit,
});
export type ShopListQuery = z.infer<typeof shopListQuerySchema>;

export const shopViewSchema = z.object({
  id: z.uuid(),
  panditId: z.uuid(),
  bookingId: z.uuid().nullable(),
  shopperUserId: z.uuid(),
  dueDate: day,
  checklist: z.string(),
  status: z.enum(MYSTERY_SHOP_STATUSES),
  outcome: z.enum(MYSTERY_SHOP_OUTCOMES).nullable(),
  notes: z.string().nullable(),
  completedAt: z.string().nullable(),
  flagId: z.uuid().nullable(),
  createdBy: z.uuid(),
  createdAt: z.string(),
});
export type ShopView = z.infer<typeof shopViewSchema>;
export const shopListSchema = page(shopViewSchema);

// -------------------------------------------------------------- penalties
export const proposePenaltySchema = z.strictObject({ reason: z.string().trim().min(1).max(1000) });
export type ProposePenaltyBody = z.infer<typeof proposePenaltySchema>;

export const decidePenaltySchema = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().min(1).max(1000).optional(),
});
export type DecidePenaltyBody = z.infer<typeof decidePenaltySchema>;

export const penaltyListQuerySchema = z.strictObject({
  status: z.enum(PENALTY_STATUSES).optional(),
  pandit: z.uuid().optional(),
  cursor,
  limit,
});
export type PenaltyListQuery = z.infer<typeof penaltyListQuerySchema>;

export const penaltyViewSchema = z.object({
  id: z.uuid(),
  panditId: z.uuid(),
  flagId: z.uuid(),
  proposedBy: z.uuid(),
  reason: z.string(),
  status: z.enum(PENALTY_STATUSES),
  proposedStep: z.number().int(),
  step: z.number().int().nullable(),
  kind: z.enum(PENALTY_KINDS).nullable(),
  deductionPaise: z.number().int().nullable(),
  rulesVersion: z.number().int().nullable(),
  decidedBy: z.uuid().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  appliedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type PenaltyView = z.infer<typeof penaltyViewSchema>;
export const penaltyListSchema = page(penaltyViewSchema);

export const panditPenaltyListQuerySchema = z.strictObject({ cursor, limit });
export type PanditPenaltyListQuery = z.infer<typeof panditPenaltyListQuerySchema>;

/** What the pandit sees: the reason text and the outcome, never who proposed or approved. */
export const panditPenaltyViewSchema = z.object({
  id: z.uuid(),
  kind: z.enum(PENALTY_KINDS),
  step: z.number().int(),
  reason: z.string(),
  deductionPaise: z.number().int(),
  decidedAt: z.string(),
});
export type PanditPenaltyView = z.infer<typeof panditPenaltyViewSchema>;
export const panditPenaltyListSchema = page(panditPenaltyViewSchema);

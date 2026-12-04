import { z } from 'zod';
import {
  BATCH_STATUSES,
  DEDUCTION_STATUSES,
  EARNING_KINDS,
  EARNING_STATUSES,
  PAYOUT_STATUSES,
} from '../constants.js';

export const idParamSchema = z.uuid();

const page = {
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const pageQuerySchema = z.strictObject(page);
export type PageQuery = z.infer<typeof pageQuerySchema>;

export const batchesQuerySchema = z.strictObject({
  ...page,
  status: z.enum(BATCH_STATUSES).optional(),
});
export const payoutsQuerySchema = z.strictObject({
  ...page,
  status: z.enum(PAYOUT_STATUSES).optional(),
  panditId: z.uuid().optional(),
  batchId: z.uuid().optional(),
});
export const earningsQuerySchema = z.strictObject({
  ...page,
  status: z.enum(EARNING_STATUSES).optional(),
  kind: z.enum(EARNING_KINDS).optional(),
  panditId: z.uuid().optional(),
});
export const deductionsQuerySchema = z.strictObject({
  ...page,
  status: z.enum(DEDUCTION_STATUSES).optional(),
  panditId: z.uuid().optional(),
});
export const ledgerQuerySchema = z.strictObject({
  ...page,
  account: z.string().trim().min(1).max(100).optional(),
  refId: z.string().trim().min(1).max(100).optional(),
});

export const configBodySchema = z.strictObject({
  panditShareBps: z.number().int().min(0).max(10_000),
  holdHours: z.number().int().min(0).max(720),
  minPayoutPaise: z.number().int().min(0).max(100_000_000),
  note: z.string().trim().max(300).optional(),
});
export type ConfigBody = z.infer<typeof configBodySchema>;

export const cancelBatchSchema = z.strictObject({ reason: z.string().trim().max(300).optional() });
export const waiveSchema = z.strictObject({ reason: z.string().trim().min(3).max(300) });
export const emptyBodySchema = z.strictObject({});

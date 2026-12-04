import { z } from 'zod';

export const idParamSchema = z.uuid();

export const pageQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PageQueryInput = z.infer<typeof pageQuerySchema>;

/** Deliberately loose: a malformed code gets the same 404 as an unknown one (checked in the service). */
export const applyReferralSchema = z.strictObject({ code: z.string().trim().min(1).max(32) });
export type ApplyReferralBody = z.infer<typeof applyReferralSchema>;

export const updateTierSchema = z
  .strictObject({
    threshold: z.number().int().min(1).max(100_000),
    nameEn: z.string().trim().min(1).max(80),
    nameHi: z.string().trim().min(1).max(80),
    bonusPaise: z.number().int().min(0).max(100_000_000),
    perksEn: z.string().trim().max(1000),
    perksHi: z.string().trim().max(1000),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateTierBody = z.infer<typeof updateTierSchema>;

export const createConfigSchema = z.strictObject({
  paisePerPoint: z.number().int().min(100).max(100_000_000),
  referralPoints: z.number().int().min(0).max(1_000_000),
});
export type CreateConfigBody = z.infer<typeof createConfigSchema>;

export const adjustSchema = z.strictObject({
  userId: z.uuid(),
  points: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, 'points must not be zero'),
  reason: z.string().trim().min(3).max(500),
});
export type AdjustBody = z.infer<typeof adjustSchema>;

export const adminReferralsQuerySchema = z.strictObject({
  status: z.enum(['pending', 'rewarded']).optional(),
  userId: z.uuid().optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminReferralsQuery = z.infer<typeof adminReferralsQuerySchema>;

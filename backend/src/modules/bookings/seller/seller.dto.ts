import { z } from 'zod';
import { canonicalState, INDIA_STATES } from '../../../common/geo/india-states.js';
import { GSTIN_PATTERN } from '../../../db/schema/seller.js';

const stateSchema = z.preprocess(
  (v) => (typeof v === 'string' ? (canonicalState(v) ?? v.trim()) : v),
  z.enum(INDIA_STATES),
);

/** PUT /admin/settings/seller. Strict: unknown keys are a 400. GSTIN is trimmed and upper-cased, the state canonicalised. */
export const putSellerSchema = z
  .object({
    legalName: z.string().trim().min(2).max(200),
    gstin: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(z.string().regex(GSTIN_PATTERN, 'must be a 15-character GSTIN, e.g. 29ABCDE1234F1Z5')),
    address: z.string().trim().min(5).max(500),
    state: stateSchema,
  })
  .strict();
export type PutSellerBody = z.infer<typeof putSellerSchema>;

const sellerFields = z.object({
  legalName: z.string(),
  gstin: z.string(),
  address: z.string(),
  state: z.string(),
});

/** GET|PUT /admin/settings/seller. */
export const sellerSettingsSchema = z.object({
  /** The admin-managed profile, or null until it was saved once. */
  seller: sellerFields.nullable(),
  updatedAt: z.string().nullable(),
  /** User id of the last editor (never a name). */
  updatedBy: z.uuid().nullable(),
  /** True when invoices can be issued: a complete DB profile, or else a complete env fallback. */
  sellerConfigured: z.boolean(),
  /** Where the seller printed on documents comes from right now. */
  source: z.enum(['database', 'env', 'none']),
});
export type SellerSettingsView = z.infer<typeof sellerSettingsSchema>;

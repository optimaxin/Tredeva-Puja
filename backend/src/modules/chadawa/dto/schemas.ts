import { z } from 'zod';
import { CHADAWA_STATUSES } from '../../../db/schema/temples.js';
import { chadawaConfigDataSchema } from '../config.js';
import { CHADAWA_DEFAULT_LIMIT, CHADAWA_MAX_LIMIT } from '../constants.js';

export const idParamSchema = z.uuid();

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase letters, digits and dashes')
  .max(80);
const providerId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{3,64}$/, 'not a gateway id');

// ----------------------------------------------------------------------------- customer
export const createQuoteSchema = z.strictObject({
  templeId: z.uuid(),
  offeringId: z.uuid(),
  /** Required for a custom-amount offering; for a fixed one it must be omitted or equal. Integer paise. */
  amountPaise: z.number().int().positive().max(1_000_000_000).optional(),
  sankalpNames: optionalText(300),
});
export type CreateQuoteBody = z.infer<typeof createQuoteSchema>;

export const verifyChadawaSchema = z.strictObject({
  quoteId: z.uuid(),
  razorpayOrderId: providerId,
  razorpayPaymentId: providerId,
  razorpaySignature: z.string().trim().min(1).max(200),
});
export type VerifyChadawaBody = z.infer<typeof verifyChadawaSchema>;

export const listQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(CHADAWA_MAX_LIMIT).default(CHADAWA_DEFAULT_LIMIT),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

// ----------------------------------------------------------------------------- admin
export const adminListQuerySchema = z.strictObject({
  temple: z.uuid().optional(),
  status: z.enum(CHADAWA_STATUSES).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(CHADAWA_MAX_LIMIT).default(CHADAWA_DEFAULT_LIMIT),
});
export type AdminListQueryInput = z.infer<typeof adminListQuerySchema>;

export const refundBodySchema = z.strictObject({ reason: text(500) });
export type RefundBody = z.infer<typeof refundBodySchema>;

const offeringFields = {
  slug,
  name: text(200),
  nameHi: optionalText(200),
  description: optionalText(2000),
  descriptionHi: optionalText(2000),
  /** Present = a fixed amount (min = max = amount); absent = custom inside [minPaise, maxPaise]. */
  amountPaise: z.number().int().positive().max(1_000_000_000).nullable().optional(),
  minPaise: z.number().int().positive().max(1_000_000_000).optional(),
  maxPaise: z.number().int().positive().max(1_000_000_000).optional(),
  isActive: z.boolean().optional(),
  sort: z.number().int().min(-10_000).max(10_000).optional(),
};

export const createOfferingSchema = z.strictObject({ ...offeringFields }).superRefine((o, ctx) => {
  if (o.amountPaise == null && (o.minPaise === undefined || o.maxPaise === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['minPaise'],
      message: 'a custom-amount offering needs minPaise and maxPaise',
    });
  }
  if (o.minPaise !== undefined && o.maxPaise !== undefined && o.maxPaise < o.minPaise) {
    ctx.addIssue({ code: 'custom', path: ['maxPaise'], message: 'must be at least minPaise' });
  }
  if (o.amountPaise != null && (o.minPaise !== undefined || o.maxPaise !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['amountPaise'],
      message: 'a fixed offering takes no minPaise / maxPaise',
    });
  }
});
export type CreateOfferingBody = z.infer<typeof createOfferingSchema>;

export const updateOfferingSchema = z
  .strictObject({
    slug: offeringFields.slug.optional(),
    name: offeringFields.name.optional(),
    nameHi: offeringFields.nameHi,
    description: offeringFields.description,
    descriptionHi: offeringFields.descriptionHi,
    amountPaise: offeringFields.amountPaise,
    minPaise: offeringFields.minPaise,
    maxPaise: offeringFields.maxPaise,
    isActive: offeringFields.isActive,
    sort: offeringFields.sort,
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to update');
export type UpdateOfferingBody = z.infer<typeof updateOfferingSchema>;

export const offeringParamsSchema = z.object({ id: z.uuid(), offeringId: z.uuid() });

export const putConfigSchema = z.strictObject({
  data: chadawaConfigDataSchema,
  confirmedByBusiness: z.boolean(),
  note: z.string().trim().max(500).optional(),
});
export type PutConfigBody = z.infer<typeof putConfigSchema>;

// ----------------------------------------------------------------------------- responses (OpenAPI)
export const quoteViewSchema = z.object({
  quoteId: z.uuid(),
  offeringPaise: z.number().int(),
  feePaise: z.number().int(),
  feeGstPaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.literal('INR'),
  expiresAt: z.string(),
});
export const payOrderSchema = z.object({
  orderId: z.string(),
  keyId: z.string(),
  amountPaise: z.number().int(),
  currency: z.literal('INR'),
  reference: z.string(),
  prefill: z.object({
    name: z.string().nullable(),
    email: z.string().nullable(),
    contact: z.string().nullable(),
  }),
});
export const chadawaViewSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(CHADAWA_STATUSES),
  temple: z.object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    nameHi: z.string().nullable(),
  }),
  offering: z.object({ id: z.uuid(), name: z.string(), nameHi: z.string().nullable() }),
  offeringPaise: z.number().int(),
  feePaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.literal('INR'),
  sankalpNames: z.string().nullable(),
  paidAt: z.string().nullable(),
  createdAt: z.string(),
  receipt: z.object({
    available: z.boolean(),
    number: z.string().nullable(),
    url: z.string().nullable(),
  }),
});
export const chadawaListSchema = z.object({
  items: z.array(chadawaViewSchema),
  nextCursor: z.string().nullable(),
});

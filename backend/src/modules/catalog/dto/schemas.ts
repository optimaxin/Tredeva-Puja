import { z } from 'zod';
import { PUJA_MODES, PUJA_STATUSES } from '../../../db/schema/catalog.js';
import {
  MAX_ALIASES,
  MAX_MODES,
  MAX_PRICE_PAISE,
  PUBLIC_LIST_DEFAULT_LIMIT,
  PUBLIC_LIST_MAX_LIMIT,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_CHARS,
  SEARCH_MAX_LIMIT,
  IMAGE_KINDS,
} from '../constants.js';

// ----------------------------------------------------------------- shared
export const idParamSchema = z.uuid();
export const slugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lower-case letters, digits and single hyphens');
export const imageKindParamSchema = z.enum(IMAGE_KINDS);

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

// ----------------------------------------------------------------- public views
export const refSchema = z.object({ slug: z.string(), nameEn: z.string(), nameHi: z.string() });
export const modeInfoSchema = z.object({
  mode: z.enum(PUJA_MODES),
  durationMinutes: z.number().int().min(15).max(1440),
  basePricePaise: z.number().int().min(0).max(MAX_PRICE_PAISE).nullable(),
});
export const taxonomySummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  nameEn: z.string(),
  nameHi: z.string(),
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  imageUrl: z.string().nullable(),
  pujaCount: z.number().int(),
});
export const taxonomyListSchema = z.object({ items: z.array(taxonomySummarySchema) });

export const pujaSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  nameEn: z.string(),
  nameHi: z.string(),
  shortDescriptionEn: z.string().nullable(),
  shortDescriptionHi: z.string().nullable(),
  imageUrl: z.string().nullable(),
  category: refSchema.nullable(),
  deity: refSchema.nullable(),
  modes: z.array(modeInfoSchema),
  fromPricePaise: z.number().int().nullable(),
});
export const pujaHitSchema = pujaSummarySchema.extend({ matchedAlias: z.string().nullable() });
export const faqSchema = z.object({
  qEn: text(300),
  qHi: text(300),
  aEn: text(2000),
  aHi: text(2000),
});
export const pujaDetailSchema = pujaSummarySchema.extend({
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  benefitsEn: z.array(z.string()),
  benefitsHi: z.array(z.string()),
  faqs: z.array(faqSchema),
  aliases: z.array(z.string()),
  related: z.array(pujaSummarySchema),
  publishedAt: z.string(),
  updatedAt: z.string(),
});
export const pujaRedirectSchema = z.object({ redirectTo: z.string() });
export const pujaListSchema = z.object({
  items: z.array(pujaSummarySchema),
  nextCursor: z.string().nullable(),
});
export const searchResultSchema = z.object({ items: z.array(pujaHitSchema) });
export const slugListSchema = z.object({
  items: z.array(z.object({ slug: z.string(), updatedAt: z.string() })),
});
export const festivalSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  nameEn: z.string(),
  nameHi: z.string(),
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  startsOn: z.string(),
  endsOn: z.string(),
  imageUrl: z.string().nullable(),
});
export const festivalSchema = festivalSummarySchema.extend({ pujas: z.array(pujaSummarySchema) });
export const festivalListSchema = z.object({ items: z.array(festivalSummarySchema) });

// ----------------------------------------------------------------- public queries
export const pujaListQuerySchema = z.strictObject({
  category: slugSchema.optional(),
  deity: slugSchema.optional(),
  mode: z.enum(PUJA_MODES).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PUBLIC_LIST_MAX_LIMIT)
    .default(PUBLIC_LIST_DEFAULT_LIMIT),
});
export type PujaListQuery = z.infer<typeof pujaListQuerySchema>;

export const searchQuerySchema = z.strictObject({
  q: z.string().min(1).max(SEARCH_MAX_CHARS),
  limit: z.coerce.number().int().min(1).max(SEARCH_MAX_LIMIT).default(SEARCH_DEFAULT_LIMIT),
});
export type SearchQueryInput = z.infer<typeof searchQuerySchema>;

// ----------------------------------------------------------------- admin inputs
const taxonomyFields = {
  slug: slugSchema,
  nameEn: text(120),
  nameHi: text(120),
  descriptionEn: optionalText(2000),
  descriptionHi: optionalText(2000),
  position: z.number().int().min(0).max(10_000),
};
export const createTaxonomySchema = z.strictObject({
  ...taxonomyFields,
  descriptionEn: taxonomyFields.descriptionEn.default(null),
  descriptionHi: taxonomyFields.descriptionHi.default(null),
  position: taxonomyFields.position.default(0),
});
export const updateTaxonomySchema = z
  .strictObject({ ...taxonomyFields, active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type CreateTaxonomyInput = z.infer<typeof createTaxonomySchema>;
export type UpdateTaxonomyInput = z.infer<typeof updateTaxonomySchema>;

export const adminTaxonomySchema = taxonomySummarySchema.omit({ pujaCount: true }).extend({
  imageKey: z.string().nullable(),
  position: z.number().int(),
  active: z.boolean(),
  pujaCount: z.number().int(),
});
export const adminTaxonomyListSchema = z.object({ items: z.array(adminTaxonomySchema) });

const pujaFields = {
  slug: slugSchema,
  categoryId: z.uuid().nullable(),
  deityId: z.uuid().nullable(),
  nameEn: text(160),
  nameHi: text(160),
  shortDescriptionEn: optionalText(300),
  shortDescriptionHi: optionalText(300),
  descriptionEn: optionalText(10_000),
  descriptionHi: optionalText(10_000),
  benefitsEn: z.array(text(300)).max(20),
  benefitsHi: z.array(text(300)).max(20),
  faqs: z.array(faqSchema).max(20),
  samagriKitId: z.uuid().nullable(),
  attributes: z.record(z.string(), z.unknown()),
  position: z.number().int().min(0).max(10_000),
};
export const createPujaSchema = z.strictObject({
  slug: pujaFields.slug,
  nameEn: pujaFields.nameEn,
  nameHi: pujaFields.nameHi,
  categoryId: pujaFields.categoryId.default(null),
  deityId: pujaFields.deityId.default(null),
  shortDescriptionEn: pujaFields.shortDescriptionEn.default(null),
  shortDescriptionHi: pujaFields.shortDescriptionHi.default(null),
  descriptionEn: pujaFields.descriptionEn.default(null),
  descriptionHi: pujaFields.descriptionHi.default(null),
  benefitsEn: pujaFields.benefitsEn.default([]),
  benefitsHi: pujaFields.benefitsHi.default([]),
  faqs: pujaFields.faqs.default([]),
  samagriKitId: pujaFields.samagriKitId.default(null),
  attributes: pujaFields.attributes.default({}),
  position: pujaFields.position.default(0),
});
export const updatePujaSchema = z
  .strictObject(pujaFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type CreatePujaInput = z.infer<typeof createPujaSchema>;
export type UpdatePujaInput = z.infer<typeof updatePujaSchema>;

export const modesBodySchema = z.strictObject({
  modes: z
    .array(
      z.strictObject({
        mode: z.enum(PUJA_MODES),
        durationMinutes: z.number().int().min(15).max(1440),
        basePricePaise: z.number().int().min(0).max(MAX_PRICE_PAISE).nullable(),
      }),
    )
    .max(MAX_MODES)
    .refine((m) => new Set(m.map((x) => x.mode)).size === m.length, 'each mode at most once'),
});
export type ModesBody = z.infer<typeof modesBodySchema>;

export const aliasesBodySchema = z.strictObject({
  aliases: z.array(z.string().trim().min(1).max(80)).max(MAX_ALIASES),
});
export type AliasesBody = z.infer<typeof aliasesBodySchema>;

export const adminPujaSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  status: z.enum(PUJA_STATUSES),
  categoryId: z.uuid().nullable(),
  deityId: z.uuid().nullable(),
  nameEn: z.string(),
  nameHi: z.string(),
  shortDescriptionEn: z.string().nullable(),
  shortDescriptionHi: z.string().nullable(),
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  benefitsEn: z.array(z.string()),
  benefitsHi: z.array(z.string()),
  faqs: z.array(faqSchema),
  imageKey: z.string().nullable(),
  imageUrl: z.string().nullable(),
  samagriKitId: z.uuid().nullable(),
  attributes: z.record(z.string(), z.unknown()),
  position: z.number().int(),
  modes: z.array(modeInfoSchema),
  aliases: z.array(z.string()),
  publishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const adminPujaListItemSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  status: z.enum(PUJA_STATUSES),
  nameEn: z.string(),
  nameHi: z.string(),
  categoryId: z.uuid().nullable(),
  deityId: z.uuid().nullable(),
  priced: z.boolean(),
  updatedAt: z.string(),
});
export const adminPujaListSchema = z.object({
  items: z.array(adminPujaListItemSchema),
  nextCursor: z.string().nullable(),
});
export const adminPujaListQuerySchema = z.strictObject({
  status: z.enum(PUJA_STATUSES).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminPujaListQueryInput = z.infer<typeof adminPujaListQuerySchema>;

const festivalFields = {
  slug: slugSchema,
  nameEn: text(160),
  nameHi: text(160),
  descriptionEn: optionalText(5000),
  descriptionHi: optionalText(5000),
  startsOn: dateOnly,
  endsOn: dateOnly,
  published: z.boolean(),
  pujaIds: z
    .array(z.uuid())
    .max(60)
    .refine((ids) => new Set(ids).size === ids.length, 'each puja at most once'),
};
const datesOrdered = (v: { startsOn?: string; endsOn?: string }) =>
  v.startsOn === undefined || v.endsOn === undefined || v.endsOn >= v.startsOn;
export const createFestivalSchema = z
  .strictObject({
    ...festivalFields,
    descriptionEn: festivalFields.descriptionEn.default(null),
    descriptionHi: festivalFields.descriptionHi.default(null),
    published: festivalFields.published.default(false),
    pujaIds: festivalFields.pujaIds.default([]),
  })
  .refine(datesOrdered, { message: 'endsOn must not be before startsOn', path: ['endsOn'] });
export const updateFestivalSchema = z
  .strictObject(festivalFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update')
  .refine(datesOrdered, { message: 'endsOn must not be before startsOn', path: ['endsOn'] });
export type CreateFestivalInput = z.infer<typeof createFestivalSchema>;
export type UpdateFestivalInput = z.infer<typeof updateFestivalSchema>;

export const adminFestivalSchema = festivalSummarySchema.extend({
  imageKey: z.string().nullable(),
  published: z.boolean(),
  pujaIds: z.array(z.uuid()),
});
export const adminFestivalListSchema = z.object({ items: z.array(adminFestivalSchema) });
export const imageResultSchema = z.object({
  imageKey: z.string(),
  imageUrl: z.string().nullable(),
});

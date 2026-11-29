import { z } from 'zod';
import { INDIA_STATES } from '../../../common/geo/india-states.js';
import { TEMPLE_DOCUMENT_KINDS, TEMPLE_STATUSES } from '../../../db/schema/temples.js';
import { BUSINESS_TYPES, TEMPLES_DEFAULT_LIMIT, TEMPLES_MAX_LIMIT } from '../constants.js';

export const idParamSchema = z.uuid();
export const slugParamSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80);

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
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
const stateSchema = z.enum(INDIA_STATES as unknown as [string, ...string[]]);
const imageUrl = z.url({ protocol: /^https$/ }).max(500);

// ----------------------------------------------------------------------------- public
export const publicTempleQuerySchema = z.strictObject({
  city: text(80).optional(),
  deity: slug.optional(),
  q: text(80).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(TEMPLES_MAX_LIMIT).default(TEMPLES_DEFAULT_LIMIT),
});
export type PublicTempleQueryInput = z.infer<typeof publicTempleQuerySchema>;

export const publicTempleSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  nameHi: z.string().nullable(),
  legalName: z.string(),
  city: z.string(),
  state: z.string(),
  deitySlugs: z.array(z.string()),
  description: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  images: z.array(z.string()),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
});
export const publicTempleListSchema = z.object({
  items: z.array(publicTempleSchema),
  nextCursor: z.string().nullable(),
});

// ----------------------------------------------------------------------------- admin
export const adminTempleQuerySchema = z.strictObject({
  status: z.enum(TEMPLE_STATUSES).optional(),
  q: text(80).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(TEMPLES_MAX_LIMIT).default(TEMPLES_DEFAULT_LIMIT),
});
export type AdminTempleQueryInput = z.infer<typeof adminTempleQuerySchema>;

const templeFields = {
  name: text(200, 2),
  nameHi: optionalText(200),
  legalName: text(200, 2),
  registrationNo: optionalText(80),
  city: text(80),
  state: stateSchema,
  deitySlugs: z.array(slug).max(10),
  description: optionalText(5000),
  descriptionHi: optionalText(5000),
  images: z.array(imageUrl).max(8),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  commissionBps: z.number().int().min(0).max(10_000),
};

const needsBothCoords = (
  b: { latitude?: number | null | undefined; longitude?: number | null | undefined },
  ctx: z.RefinementCtx,
) => {
  const lat = b.latitude ?? null;
  const lng = b.longitude ?? null;
  if ((lat === null) !== (lng === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['latitude'],
      message: 'send latitude and longitude together',
    });
  }
};

export const createTempleSchema = z
  .strictObject({
    slug,
    name: templeFields.name,
    nameHi: templeFields.nameHi,
    legalName: templeFields.legalName,
    registrationNo: templeFields.registrationNo,
    city: templeFields.city,
    state: templeFields.state,
    deitySlugs: templeFields.deitySlugs.default([]),
    description: templeFields.description,
    descriptionHi: templeFields.descriptionHi,
    images: templeFields.images.default([]),
    latitude: templeFields.latitude,
    longitude: templeFields.longitude,
    commissionBps: templeFields.commissionBps.default(0),
  })
  .superRefine(needsBothCoords);
export type CreateTempleBody = z.infer<typeof createTempleSchema>;

export const updateTempleSchema = z
  .strictObject({
    slug: slug.optional(),
    name: templeFields.name.optional(),
    nameHi: templeFields.nameHi,
    legalName: templeFields.legalName.optional(),
    registrationNo: templeFields.registrationNo,
    city: templeFields.city.optional(),
    state: templeFields.state.optional(),
    deitySlugs: templeFields.deitySlugs.optional(),
    description: templeFields.description,
    descriptionHi: templeFields.descriptionHi,
    images: templeFields.images.optional(),
    latitude: templeFields.latitude,
    longitude: templeFields.longitude,
    commissionBps: templeFields.commissionBps.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to update')
  .superRefine(needsBothCoords);
export type UpdateTempleBody = z.infer<typeof updateTempleSchema>;

/** `POST /admin/temples/:id/documents?kind=&registrationNo=` carries the FILE as the request body (raw bytes). */
export const documentQuerySchema = z.strictObject({
  kind: z.enum(TEMPLE_DOCUMENT_KINDS),
  registrationNo: text(80).optional(),
});
export type DocumentQuery = z.infer<typeof documentQuerySchema>;

export const putBankSchema = z.strictObject({
  holderName: text(120, 2),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'not an IFSC code'),
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{5,20}$/, 'digits only, 5 to 20'),
});
export type PutBankBody = z.infer<typeof putBankSchema>;

export const verifyBankSchema = z.strictObject({
  /** The admin attests that the account holder name matches the trust's legal name. */
  holderMatchesLegalName: z.literal(true),
});

export const putVideoSchema = z.strictObject({ notes: text(2000, 10) });
export type PutVideoBody = z.infer<typeof putVideoSchema>;

export const activateSchema = z.strictObject({ confirm: z.literal(true) });
export const suspendSchema = z.strictObject({ reason: text(500) });
export type SuspendBody = z.infer<typeof suspendSchema>;

const phone = z
  .string()
  .trim()
  .regex(/^[0-9]{8,15}$/, 'digits only, 8 to 15');
const pan = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'not a PAN');
export const createLinkedAccountSchema = z.strictObject({
  email: z.email().max(132),
  phone,
  contactName: text(255, 4),
  businessType: z.enum(BUSINESS_TYPES),
  category: text(80),
  subcategory: text(80),
  address: z.strictObject({
    street1: text(100),
    street2: text(100).optional(),
    city: text(100),
    state: text(32, 2),
    postalCode: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/, '6 digits'),
  }),
  pan: pan.optional(),
  gst: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'not a GSTIN')
    .optional(),
  stakeholder: z
    .strictObject({
      name: text(255, 2),
      email: z.email().max(132),
      percentageOwnership: z.number().min(0).max(100).optional(),
      phone: phone.optional(),
      pan: pan.optional(),
    })
    .optional(),
});
export type CreateLinkedAccountBody = z.infer<typeof createLinkedAccountSchema>;

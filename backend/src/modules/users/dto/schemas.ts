import { z } from 'zod';
import { INDIA_STATES } from '../../../common/geo/india-states.js';
import { FAMILY_RELATIONS, LOCALES, ROLES } from '../../../db/schema/enums.js';
import { PERMISSIONS } from '../../../db/schema/permissions.js';

export const MAX_ADDRESSES = 20;
export const MAX_FAMILY_MEMBERS = 30;

const nonEmpty = (max: number) => z.string().trim().min(1).max(max);
/** Optional text: empty/blank input is stored as null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));

const atLeastOneField = (value: object) => Object.keys(value).length > 0;
const AT_LEAST_ONE = { message: 'At least one field is required' };

// ---------------------------------------------------------------- profile

export const updateMeSchema = z
  .strictObject({
    displayName: nonEmpty(80),
    locale: z.enum(LOCALES),
  })
  .partial()
  .refine(atLeastOneField, AT_LEAST_ONE);
export type UpdateMeInput = z.output<typeof updateMeSchema>;

// -------------------------------------------------------------- addresses

const addressFields = {
  label: nonEmpty(40),
  line1: nonEmpty(200),
  line2: optionalText(200),
  landmark: optionalText(120),
  city: nonEmpty(80),
  state: z.enum(INDIA_STATES),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'must be a 6 digit Indian pincode'),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  isDefault: z.boolean(),
};

/** Latitude and longitude are both set or both null/absent. */
const coordsTogether = (v: { latitude?: number | null; longitude?: number | null }) =>
  (v.latitude === undefined) === (v.longitude === undefined) &&
  (v.latitude === null) === (v.longitude === null);
const COORDS_TOGETHER = {
  message: 'latitude and longitude must be provided together',
  path: ['latitude'],
};

export const createAddressSchema = z
  .strictObject({
    label: addressFields.label,
    line1: addressFields.line1,
    line2: addressFields.line2.optional().default(null),
    landmark: addressFields.landmark.optional().default(null),
    city: addressFields.city,
    state: addressFields.state,
    pincode: addressFields.pincode,
    latitude: addressFields.latitude.optional().default(null),
    longitude: addressFields.longitude.optional().default(null),
    isDefault: addressFields.isDefault.optional().default(false),
  })
  .refine(coordsTogether, COORDS_TOGETHER);
export type CreateAddressInput = z.output<typeof createAddressSchema>;

export const updateAddressSchema = z
  .strictObject(addressFields)
  .partial()
  .refine(atLeastOneField, AT_LEAST_ONE)
  .refine(coordsTogether, COORDS_TOGETHER);
export type UpdateAddressInput = z.output<typeof updateAddressSchema>;

// --------------------------------------------------------- family members

const isRealDate = (value: string): boolean => {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d &&
    y >= 1900 &&
    date.getTime() <= Date.now()
  );
};

const dateOfBirth = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine(isRealDate, 'must be a real date between 1900 and today')
  .nullable();

const familyFields = {
  name: nonEmpty(100),
  relation: z.enum(FAMILY_RELATIONS),
  gotra: optionalText(60),
  dateOfBirth,
  nakshatra: optionalText(40),
};

export const createFamilyMemberSchema = z.strictObject({
  name: familyFields.name,
  relation: familyFields.relation,
  gotra: familyFields.gotra.optional().default(null),
  dateOfBirth: familyFields.dateOfBirth.optional().default(null),
  nakshatra: familyFields.nakshatra.optional().default(null),
});
export type CreateFamilyMemberInput = z.output<typeof createFamilyMemberSchema>;

export const updateFamilyMemberSchema = z
  .strictObject(familyFields)
  .partial()
  .refine(atLeastOneField, AT_LEAST_ONE);
export type UpdateFamilyMemberInput = z.output<typeof updateFamilyMemberSchema>;

// ------------------------------------------------------------------ shared

export const idParamSchema = z.uuid();

// --------------------------------------------------------------- responses
// Used for OpenAPI documentation (the frontend generates its client from it).

const isoDate = z.iso.datetime();

export const meResponseSchema = z.object({
  id: z.uuid(),
  firebaseUid: z.string(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  photoUrl: z.string().nullable(),
  locale: z.enum(LOCALES),
  /** True once an OTP-verified phone is on file (required to book). Never reverts to false. */
  phoneVerified: z.boolean(),
  phoneVerifiedAt: isoDate.nullable(),
  /** True while an admin-issued temporary password is still in use: change it at POST /me/password-changed. */
  mustChangePassword: z.boolean(),
  roles: z.array(z.enum(ROLES)),
  /** Feature permissions: all for admin/super_admin, the ticked set for staff, [] otherwise. */
  permissions: z.array(z.enum(PERMISSIONS)),
  createdAt: isoDate,
});

export const addressResponseSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  landmark: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  pincode: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  isDefault: z.boolean(),
  createdAt: isoDate,
});
export const addressListResponseSchema = z.object({ items: z.array(addressResponseSchema) });

export const familyMemberResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  relation: z.enum(FAMILY_RELATIONS),
  gotra: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  nakshatra: z.string().nullable(),
  createdAt: isoDate,
});
export const familyMemberListResponseSchema = z.object({
  items: z.array(familyMemberResponseSchema),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
export type AddressResponse = z.infer<typeof addressResponseSchema>;
export type FamilyMemberResponse = z.infer<typeof familyMemberResponseSchema>;

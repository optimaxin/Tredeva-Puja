import { z } from 'zod';
import { INDIA_STATES } from '../../../common/geo/india-states.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const geocodeRequestSchema = z.strictObject({
  line1: text(200),
  line2: optionalText(200),
  landmark: optionalText(120),
  city: text(80),
  state: text(80),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'must be a 6-digit PIN code'),
});
export type GeocodeRequest = z.output<typeof geocodeRequestSchema>;

export const GEOCODE_PRECISIONS = ['address', 'street', 'area'] as const;
export type GeocodePrecision = (typeof GEOCODE_PRECISIONS)[number];

export const geocodeResponseSchema = z.object({
  found: z.boolean(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  /** address: a building or house point, street: a street, area: PIN code or locality only. */
  precision: z.enum(GEOCODE_PRECISIONS).nullable(),
  /** True when the pin is only roughly right (area precision, low confidence, PIN mismatch). */
  approximate: z.boolean(),
  confidence: z.number().min(0).max(1).nullable(),
  matchedTitle: z.string().nullable(),
});
export type GeocodeResponse = z.output<typeof geocodeResponseSchema>;

export const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const pincodeParamSchema = z.string().regex(PINCODE_PATTERN, 'must be a 6-digit PIN code');

export const PINCODE_LOOKUP_SOURCES = ['cache', 'indiapost', 'aws'] as const;
export type PincodeLookupSource = (typeof PINCODE_LOOKUP_SOURCES)[number];

export const pincodeResponseSchema = z.object({
  pincode: z.string(),
  /** Canonical state or UT; null when the upstream spelling is not one we recognise. */
  state: z.enum(INDIA_STATES).nullable(),
  district: z.string().nullable(),
  /** Unique, sorted post-office / locality names, plus the district. The City / Village options. */
  places: z.array(z.string()),
  source: z.enum(PINCODE_LOOKUP_SOURCES),
});
export type PincodeResponse = z.output<typeof pincodeResponseSchema>;

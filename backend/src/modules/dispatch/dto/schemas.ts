import { z } from 'zod';
import { BOOKING_STATUSES } from '../../../db/schema/bookings.js';
import { OFFER_REJECT_REASONS } from '../../../db/schema/dispatch.js';
import { JOBS_DEFAULT_LIMIT, JOBS_MAX_LIMIT } from '../constants.js';

export const idParamSchema = z.uuid();

export const rejectBodySchema = z.strictObject({
  reason: z.enum(OFFER_REJECT_REASONS),
  note: z
    .string()
    .trim()
    .max(200)
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
});
export type RejectBody = z.infer<typeof rejectBodySchema>;

export const startBodySchema = z.strictObject({ otp: z.string().regex(/^\d{4}$/, '4 digits') });
export type StartBody = z.infer<typeof startBodySchema>;

export const jobListQuerySchema = z.strictObject({
  scope: z.enum(['today', 'upcoming', 'past']).default('today'),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(JOBS_MAX_LIMIT).default(JOBS_DEFAULT_LIMIT),
});
export type JobListQueryInput = z.infer<typeof jobListQuerySchema>;

export const adminQueueQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(JOBS_DEFAULT_LIMIT),
});
export type AdminQueueQueryInput = z.infer<typeof adminQueueQuerySchema>;

/** `{}` or no body at all (a POST with nothing to say). */
export const emptyBodySchema = z.strictObject({}).default({});
export const unassignBodySchema = z.strictObject({ reason: z.string().trim().min(1).max(500) });
export type UnassignBody = z.infer<typeof unassignBodySchema>;
export const otpResetBodySchema = z.strictObject({
  reason: z.string().trim().max(200).optional(),
});
export type OtpResetBody = z.infer<typeof otpResetBodySchema>;

// ---------------------------------------------------------------- response shapes (documentation)
const pujaCardSchema = z.object({ slug: z.string(), nameEn: z.string(), nameHi: z.string() });

export const offerSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid(),
  status: z.enum(['offered', 'accepted', 'rejected', 'expired', 'cancelled', 'failed']),
  expiresAt: z.string(),
  puja: pujaCardSchema,
  mode: z.enum(['offline', 'online']),
  scheduledFor: z.string(),
  durationMinutes: z.number().int(),
  area: z.object({ city: z.string(), pincode: z.string().nullable() }),
  distanceKm: z.number().nullable(),
});
export const offerListSchema = z.object({ items: z.array(offerSchema) });

export const jobSummarySchema = z.object({
  bookingId: z.uuid(),
  code: z.string(),
  status: z.enum(BOOKING_STATUSES),
  puja: pujaCardSchema,
  mode: z.enum(['offline', 'online']),
  scheduledFor: z.string(),
  durationMinutes: z.number().int(),
  city: z.string(),
  customerFirstName: z.string(),
});
export const jobDetailSchema = jobSummarySchema.extend({
  address: z
    .object({
      line1: z.string(),
      line2: z.string().nullable(),
      landmark: z.string().nullable(),
      city: z.string(),
      state: z.string(),
      pincode: z.string(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
    })
    .nullable(),
  sankalpName: z.string().nullable(),
  gotra: z.string().nullable(),
  language: z.string(),
  notes: z.string().nullable(),
  canDepart: z.boolean(),
  canArrive: z.boolean(),
  canStart: z.boolean(),
  canComplete: z.boolean(),
  chatOpen: z.boolean(),
  callAvailable: z.boolean(),
  otp: z.object({ locked: z.boolean(), attemptsLeft: z.number().int() }).nullable(),
});
export const jobListSchema = z.object({
  items: z.array(jobSummarySchema),
  nextCursor: z.string().nullable(),
});

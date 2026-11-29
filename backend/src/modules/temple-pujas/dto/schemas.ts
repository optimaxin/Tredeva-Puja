import { z } from 'zod';
import {
  SLOT_STATUSES,
  TEMPLE_BOOKING_STATUSES,
  VIEWING_MODES,
} from '../../../db/schema/temple-pujas.js';
import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT, MAX_SLOT_HOURS } from '../constants.js';

export const idParamSchema = z.uuid();
export const pujaSlotParamsSchema = z.strictObject({ pujaId: z.uuid(), slotId: z.uuid() });
export const templePujaParamsSchema = z.strictObject({ id: z.uuid(), pujaId: z.uuid() });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const providerId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{3,64}$/, 'not a gateway id');
const isoInstant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

// ----------------------------------------------------------------------------- public
export const slotsQuerySchema = z.strictObject({
  /** A `YYYY-MM-DD` (IST day) or an ISO instant. Default: now. */
  from: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
  /** Default: `from` + 60 days (at most 180 days after `from`). */
  to: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
});
export type SlotsQuery = z.infer<typeof slotsQuerySchema>;

export const publicPujaSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  nameHi: z.string().nullable(),
  description: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  pricePaise: z.number().int(),
  viewingModes: z.array(z.enum(VIEWING_MODES)),
  capacity: z.number().int(),
});
export const publicPujaListSchema = z.object({ items: z.array(publicPujaSchema) });

/** A public slot never carries the stream or recording link (decision 10). */
export const publicSlotSchema = z.object({
  id: z.uuid(),
  startsAt: z.string(),
  endsAt: z.string(),
  capacity: z.number().int(),
  seatsLeft: z.number().int(),
  status: z.enum(['open', 'full', 'closed']),
});
export const publicSlotListSchema = z.object({ items: z.array(publicSlotSchema) });

// ----------------------------------------------------------------------------- customer
const sankalpNames = z.union([
  z.string().trim().max(300),
  z.array(z.string().trim().min(1).max(80)).max(10),
]);

export const bookSlotSchema = z.strictObject({
  viewingMode: z.enum(VIEWING_MODES),
  sankalpNames: sankalpNames.optional(),
});
export type BookSlotBody = z.infer<typeof bookSlotSchema>;

export const verifyBookingSchema = z.strictObject({
  bookingId: z.uuid(),
  razorpayOrderId: providerId,
  razorpayPaymentId: providerId,
  razorpaySignature: z.string().trim().min(1).max(200),
});
export type VerifyBookingBody = z.infer<typeof verifyBookingSchema>;

export const listQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).default(LIST_DEFAULT_LIMIT),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const bookingViewSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(TEMPLE_BOOKING_STATUSES),
  viewingMode: z.enum(VIEWING_MODES),
  temple: z.object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    nameHi: z.string().nullable(),
    city: z.string(),
  }),
  puja: z.object({ id: z.uuid(), name: z.string(), nameHi: z.string().nullable() }),
  slot: z.object({ id: z.uuid(), startsAt: z.string(), endsAt: z.string() }),
  pricePaise: z.number().int(),
  sankalpNames: z.string().nullable(),
  holdExpiresAt: z.string().nullable(),
  streamUrl: z.string().nullable(),
  recordingUrl: z.string().nullable(),
  createdAt: z.string(),
});
export const bookingListSchema = z.object({
  items: z.array(bookingViewSchema),
  nextCursor: z.string().nullable(),
});
export const payOrderSchema = z.object({
  orderId: z.string(),
  keyId: z.string(),
  amountPaise: z.number().int(),
  currency: z.string(),
  reference: z.string(),
  prefill: z.object({
    name: z.string().nullable(),
    email: z.string().nullable(),
    contact: z.string().nullable(),
  }),
});

// ----------------------------------------------------------------------------- admin
const pujaFields = {
  pujaTypeId: z.uuid(),
  pricePaise: z.number().int().min(100).max(100_000_000),
  viewingModes: z
    .array(z.enum(VIEWING_MODES))
    .min(1)
    .max(3)
    .refine((m) => new Set(m).size === m.length, 'duplicate viewing mode'),
  capacity: z.number().int().min(1).max(100_000),
  description: optionalText(2000),
  descriptionHi: optionalText(2000),
  isActive: z.boolean(),
};
export const createPujaSchema = z.strictObject({
  ...pujaFields,
  isActive: pujaFields.isActive.default(true),
});
export type CreatePujaBody = z.infer<typeof createPujaSchema>;
export const updatePujaSchema = z
  .strictObject(
    Object.fromEntries(Object.entries(pujaFields).map(([k, v]) => [k, v.optional()])) as {
      [K in keyof typeof pujaFields]: z.ZodOptional<(typeof pujaFields)[K]>;
    },
  )
  .refine((b) => Object.keys(b).length > 0, 'nothing to change');
export type UpdatePujaBody = z.infer<typeof updatePujaSchema>;

const rawUrl = z
  .string()
  .max(1000)
  .transform((v) => (v.trim() === '' ? null : v))
  .nullable();
const slotFields = {
  startsAt: isoInstant,
  endsAt: isoInstant,
  capacity: z.number().int().min(1).max(100_000),
  /** The raw pasted link: validated and normalised by the API (422 STREAM_URL_REJECTED). */
  streamUrl: rawUrl,
  recordingUrl: rawUrl,
  status: z.enum(SLOT_STATUSES.filter((s) => s !== 'cancelled') as ['open', 'closed']),
};
const MAX_SLOT_MS = MAX_SLOT_HOURS * 3_600_000;
// The object-level refine also runs when a field failed its own check (zod 4), so a value may not be a Date here:
// skip the window rule then and let the field error be the 400 (instead of a TypeError -> 500).
const windowOk = (b: { startsAt?: Date; endsAt?: Date }) =>
  !(b.startsAt instanceof Date) ||
  !(b.endsAt instanceof Date) ||
  (b.endsAt > b.startsAt && b.endsAt.getTime() - b.startsAt.getTime() <= MAX_SLOT_MS);
export const createSlotSchema = z
  .strictObject({
    startsAt: slotFields.startsAt,
    endsAt: slotFields.endsAt,
    capacity: slotFields.capacity,
    streamUrl: slotFields.streamUrl.optional().default(null),
    recordingUrl: slotFields.recordingUrl.optional().default(null),
    status: slotFields.status.optional().default('open'),
  })
  .refine(windowOk, 'a slot must end after it starts and last at most 24 hours');
export type CreateSlotBody = z.infer<typeof createSlotSchema>;
export const updateSlotSchema = z
  .strictObject({
    startsAt: slotFields.startsAt.optional(),
    endsAt: slotFields.endsAt.optional(),
    capacity: slotFields.capacity.optional(),
    streamUrl: slotFields.streamUrl.optional(),
    recordingUrl: slotFields.recordingUrl.optional(),
    status: slotFields.status.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to change')
  .refine(windowOk, 'a slot must end after it starts and last at most 24 hours');
export type UpdateSlotBody = z.infer<typeof updateSlotSchema>;

export const adminBookingsQuerySchema = z.strictObject({
  temple: z.uuid().optional(),
  status: z.enum(TEMPLE_BOOKING_STATUSES).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).default(LIST_DEFAULT_LIMIT),
});
export type AdminBookingsQuery = z.infer<typeof adminBookingsQuerySchema>;

export const reasonBodySchema = z.strictObject({ reason: z.string().trim().min(1).max(500) });
export type ReasonBody = z.infer<typeof reasonBodySchema>;

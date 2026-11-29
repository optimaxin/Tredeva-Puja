import { z } from 'zod';
import { TRANSFER_STATUSES, type CHADAWA_STATUSES } from '../../../db/schema/temples.js';
import { SLOT_STATUSES, TEMPLE_BOOKING_STATUSES } from '../../../db/schema/temple-pujas.js';
import {
  PORTAL_ROLES,
  REQUEST_KINDS,
  REQUEST_STATUSES,
  type RequestKind,
} from '../../../db/schema/temple-portal.js';
import { createOfferingSchema } from '../../chadawa/dto/schemas.js';
import { temporaryPasswordSchema } from '../../hiring/dto/schemas.js';
import { createPujaSchema } from '../../temple-pujas/dto/schemas.js';
import { MAX_SLOT_HOURS } from '../../temple-pujas/constants.js';
import { BUCKETS } from '../range.js';
import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT } from '../constants.js';

export const idParamSchema = z.uuid();
export const templeUserParamsSchema = z.strictObject({ templeId: z.uuid(), userId: z.uuid() });
export const templeIdParamSchema = z.strictObject({ templeId: z.uuid() });
export const pujaSlotParamSchema = z.strictObject({ id: z.uuid() });

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const day = z.iso.date();
const cursor = z.string().max(400).optional();
const limit = z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).default(LIST_DEFAULT_LIMIT);
/** Search text: a reference prefix or part of a devotee name. */
const q = z.string().trim().min(1).max(80).optional();

// ------------------------------------------------------------------------------------------------ stats
export const rangeQuerySchema = z.strictObject({ from: day.optional(), to: day.optional() });
export type RangeQuery = z.infer<typeof rangeQuerySchema>;

export const overviewQuerySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
  compare: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export type OverviewQuery = z.infer<typeof overviewQuerySchema>;

export const TIMESERIES_METRICS = [
  'chadawa_offering',
  'chadawa_count',
  'puja_bookings',
  'puja_gross',
] as const;
export type TimeseriesMetric = (typeof TIMESERIES_METRICS)[number];

export const timeseriesQuerySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
  metric: z.enum(TIMESERIES_METRICS),
  bucket: z.enum(BUCKETS).default('day'),
});
export type TimeseriesQuery = z.infer<typeof timeseriesQuerySchema>;

// ------------------------------------------------------------------------------------------------ lists
/** A temple only ever sees offerings that were paid (or paid and later refunded): never `created` or `failed`. */
export const PORTAL_CHADAWA_STATUSES = [
  'paid',
  'refunded',
] as const satisfies readonly (typeof CHADAWA_STATUSES)[number][];

const chadawaFilters = {
  status: z.enum(PORTAL_CHADAWA_STATUSES).optional(),
  transferStatus: z.enum(TRANSFER_STATUSES).optional(),
  offeringId: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  q,
};
export const chadawaListQuerySchema = z.strictObject({ ...chadawaFilters, cursor, limit });
export type ChadawaListQuery = z.infer<typeof chadawaListQuerySchema>;
export const chadawaExportQuerySchema = z.strictObject(chadawaFilters);
export type ChadawaExportQuery = z.infer<typeof chadawaExportQuerySchema>;

const bookingFilters = {
  status: z.enum(TEMPLE_BOOKING_STATUSES).optional(),
  pujaId: z.uuid().optional(),
  slotId: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  q,
};
export const bookingsListQuerySchema = z.strictObject({ ...bookingFilters, cursor, limit });
export type BookingsListQuery = z.infer<typeof bookingsListQuerySchema>;
export const bookingsExportQuerySchema = z.strictObject(bookingFilters);
export type BookingsExportQuery = z.infer<typeof bookingsExportQuerySchema>;

export const slotsQuerySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
  pujaId: z.uuid().optional(),
  status: z.enum(SLOT_STATUSES).optional(),
});
export type SlotsQuery = z.infer<typeof slotsQuerySchema>;

export const requestsQuerySchema = z.strictObject({
  status: z.enum(REQUEST_STATUSES).optional(),
  cursor,
  limit,
});
export type RequestsQuery = z.infer<typeof requestsQuerySchema>;

// ------------------------------------------------------------------------------------------------ direct decisions
export const patchOfferingSchema = z
  .strictObject({
    isActive: z.boolean().optional(),
    name: text(200).optional(),
    nameHi: optionalText(200),
    description: optionalText(2000),
    descriptionHi: optionalText(2000),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to change');
export type PatchOfferingBody = z.infer<typeof patchOfferingSchema>;

export const patchPujaSchema = z.strictObject({ isActive: z.boolean() });
export type PatchPujaBody = z.infer<typeof patchPujaSchema>;

const isoInstant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const MAX_SLOT_MS = MAX_SLOT_HOURS * 3_600_000;
const rawUrl = z
  .string()
  .max(1000)
  .transform((v) => (v.trim() === '' ? null : v))
  .nullable();

export const createSlotSchema = z
  .strictObject({
    startsAt: isoInstant,
    endsAt: isoInstant,
    capacity: z.number().int().min(1).max(100_000),
  })
  .refine(
    // A malformed instant fails its own check but the object-level refine still runs: guard before using Date methods.
    (b) =>
      b.startsAt instanceof Date &&
      b.endsAt instanceof Date &&
      b.endsAt > b.startsAt &&
      b.endsAt.getTime() - b.startsAt.getTime() <= MAX_SLOT_MS,
    'a slot must end after it starts and last at most 24 hours',
  );
export type CreateSlotBody = z.infer<typeof createSlotSchema>;

export const patchSlotSchema = z
  .strictObject({
    capacity: z.number().int().min(1).max(100_000).optional(),
    status: z.enum(['open', 'closed']).optional(),
    streamUrl: rawUrl.optional(),
    recordingUrl: rawUrl.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to change');
export type PatchSlotBody = z.infer<typeof patchSlotSchema>;

// ------------------------------------------------------------------------------------------------ requests
export const createRequestSchema = z.strictObject({
  kind: z.enum(REQUEST_KINDS),
  targetId: z.uuid().optional(),
  payload: z.record(z.string(), z.unknown()),
  reason: text(1000, 3),
});
export type CreateRequestBody = z.infer<typeof createRequestSchema>;

const paise = z.number().int().positive().max(1_000_000_000);
const imageUrl = z.url({ protocol: /^https$/ }).max(500);

export const offeringAmountPayloadSchema = z
  .strictObject({
    amountPaise: paise.nullable().optional(),
    minPaise: paise.optional(),
    maxPaise: paise.optional(),
  })
  .superRefine((p, ctx) => {
    const fixed = p.amountPaise !== undefined && p.amountPaise !== null;
    const custom = p.amountPaise === null;
    if (Object.keys(p).length === 0) {
      ctx.addIssue({ code: 'custom', path: ['amountPaise'], message: 'send an amount' });
    }
    if (fixed && (p.minPaise !== undefined || p.maxPaise !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountPaise'],
        message: 'a fixed amount takes no minPaise / maxPaise',
      });
    }
    if (custom && (p.minPaise === undefined || p.maxPaise === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['minPaise'],
        message: 'a custom amount needs minPaise and maxPaise',
      });
    }
    if (p.amountPaise === undefined && (p.minPaise !== undefined || p.maxPaise !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountPaise'],
        message: 'send amountPaise (null for a custom amount) with minPaise and maxPaise',
      });
    }
    if (p.minPaise !== undefined && p.maxPaise !== undefined && p.maxPaise < p.minPaise) {
      ctx.addIssue({ code: 'custom', path: ['maxPaise'], message: 'must be at least minPaise' });
    }
  });
export const pujaPricePayloadSchema = z.strictObject({
  pricePaise: z.number().int().min(100).max(100_000_000),
});
export const slotCancelPayloadSchema = z.strictObject({});
export const profilePayloadSchema = z
  .strictObject({
    description: optionalText(5000),
    descriptionHi: optionalText(5000),
    images: z.array(imageUrl).max(8).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to change');

/** The payload schema of each kind: the SAME validations as the admin endpoints that apply them. */
const PAYLOAD_SCHEMAS: Record<RequestKind, z.ZodType<Record<string, unknown>>> = {
  offering_create: createOfferingSchema,
  offering_change_amount: offeringAmountPayloadSchema,
  puja_create: createPujaSchema,
  puja_change_price: pujaPricePayloadSchema,
  slot_cancel: slotCancelPayloadSchema,
  profile_change: profilePayloadSchema,
};

export type PayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; issues: { path: string; message: string }[] };

/** Validates (and normalises: trimmed text, `''` -> null) a request payload for its kind. */
export function parseRequestPayload(kind: RequestKind, payload: unknown): PayloadResult {
  const r = PAYLOAD_SCHEMAS[kind].safeParse(payload);
  if (r.success) return { ok: true, payload: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  };
}

/** Which kinds are about a target, and of what type. */
export const KIND_TARGETS: Record<RequestKind, 'offering' | 'temple_puja' | 'slot' | null> = {
  offering_create: null,
  offering_change_amount: 'offering',
  puja_create: null,
  puja_change_price: 'temple_puja',
  slot_cancel: 'slot',
  profile_change: null,
};

// ------------------------------------------------------------------------------------------------ admin
export const issuePortalUserSchema = z.strictObject({
  loginEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  displayName: text(120),
  portalRole: z.enum(PORTAL_ROLES),
  temporaryPassword: temporaryPasswordSchema.optional(),
});
export type IssuePortalUserBody = z.infer<typeof issuePortalUserSchema>;

export const resetPortalPasswordSchema = z.strictObject({
  temporaryPassword: temporaryPasswordSchema.optional(),
});
export type ResetPortalPasswordBody = z.infer<typeof resetPortalPasswordSchema>;

export const patchPortalUserSchema = z
  .strictObject({ portalRole: z.enum(PORTAL_ROLES).optional(), displayName: text(120).optional() })
  .refine((b) => Object.keys(b).length > 0, 'nothing to change');
export type PatchPortalUserBody = z.infer<typeof patchPortalUserSchema>;

export const adminRequestsQuerySchema = z.strictObject({
  status: z.enum(REQUEST_STATUSES).optional(),
  templeId: z.uuid().optional(),
  cursor,
  limit,
});
export type AdminRequestsQuery = z.infer<typeof adminRequestsQuerySchema>;

export const approveSchema = z.strictObject({ note: text(1000).optional() });
export type ApproveBody = z.infer<typeof approveSchema>;
export const rejectSchema = z.strictObject({ note: text(1000) });
export type RejectBody = z.infer<typeof rejectSchema>;

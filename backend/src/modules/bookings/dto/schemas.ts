import { z } from 'zod';
import {
  BOOKING_MODES,
  BOOKING_STATUSES,
  BOOKING_TIERS,
  CITY_BANDS,
  REFUND_STATUSES,
} from '../../../db/schema/bookings.js';
import { BOOKINGS_DEFAULT_LIMIT, BOOKINGS_MAX_LIMIT } from '../constants.js';
import {
  cityBandInputSchema,
  festivalSurgeInputSchema,
  shubhMuhuratInputSchema,
  pricingConfigDataSchema,
  refundPolicyDataSchema,
} from '../pricing/config.js';

export const idParamSchema = z.uuid();
/** `:id/credit-notes/:creditNoteId` */
export const creditNoteParamsSchema = z.object({ id: z.uuid(), creditNoteId: z.uuid() });

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional();

/** YYYY-MM-DD that is a real calendar date. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'not a real date');

const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

// ----------------------------------------------------------------------------- customer: requests
export type SlotsQuery = z.infer<typeof slotsQuerySchema>;

const quoteFields = {
  pujaTypeId: z.uuid(),
  mode: z.enum(BOOKING_MODES),
  scheduledFor: instant,
  addressId: z.uuid().optional(),
  tier: z.enum(BOOKING_TIERS).default('standard'),
};

const offlineNeedsAddress = (
  b: { mode: string; addressId?: string | undefined },
  ctx: z.RefinementCtx,
) => {
  if (b.mode === 'offline' && !b.addressId) {
    ctx.addIssue({
      code: 'custom',
      path: ['addressId'],
      message: 'required for an offline (in-person) puja',
    });
  }
};

export const slotsQuerySchema = z
  .strictObject({
    pujaTypeId: z.uuid(),
    mode: z.enum(BOOKING_MODES),
    date: isoDateSchema,
    addressId: z.uuid().optional(),
  })
  .superRefine(offlineNeedsAddress);

export const quoteBodySchema = z.strictObject(quoteFields).superRefine(offlineNeedsAddress);
export type QuoteBody = z.infer<typeof quoteBodySchema>;

export const createBookingSchema = z
  .strictObject({
    ...quoteFields,
    familyMemberId: z.uuid().optional(),
    sankalpName: optionalText(120),
    gotra: optionalText(80),
    language: z.string().regex(/^[a-z]{2,3}$/, 'a language code such as hi or en'),
    notes: optionalText(500),
  })
  .superRefine(offlineNeedsAddress);
export type CreateBookingBody = z.infer<typeof createBookingSchema>;

export const bookingListQuerySchema = z.strictObject({
  status: z.enum(BOOKING_STATUSES).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(BOOKINGS_MAX_LIMIT).default(BOOKINGS_DEFAULT_LIMIT),
});
export type BookingListQueryInput = z.infer<typeof bookingListQuerySchema>;

export const cancelBodySchema = z.strictObject({ reason: text(500) });
export type CancelBody = z.infer<typeof cancelBodySchema>;

export const fakeCaptureSchema = z
  .strictObject({ bookingId: z.uuid().optional(), orderId: z.string().max(100).optional() })
  .refine(
    (b) => Boolean(b.bookingId) !== Boolean(b.orderId),
    'send exactly one of bookingId or orderId',
  );
export type FakeCaptureBody = z.infer<typeof fakeCaptureSchema>;

/** Checkout callback from Razorpay. All four fields are required; the signature is checked server side. */
const providerId = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_.-]+$/);
export const verifyPaymentSchema = z.strictObject({
  bookingId: z.uuid(),
  razorpayOrderId: providerId,
  razorpayPaymentId: providerId,
  razorpaySignature: z.string().trim().min(1).max(200),
});
export type VerifyPaymentBody = z.infer<typeof verifyPaymentSchema>;

// ----------------------------------------------------------------------------- customer: responses
export const quoteLineSchema = z.object({
  code: z.enum(['base', 'tier', 'urgency', 'time_of_day', 'festival', 'muhurat', 'city_band']),
  labelEn: z.string(),
  labelHi: z.string(),
  amountPaise: z.number().int(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export const quoteSchema = z.object({
  currency: z.literal('INR'),
  lines: z.array(quoteLineSchema),
  totalPaise: z.number().int(),
  taxablePaise: z.number().int(),
  gstPaise: z.number().int(),
  gstBps: z.number().int(),
  configVersion: z.number().int(),
  flags: z.array(z.string()),
  expiresAt: z.string(),
});

export const slotMuhuratSchema = z.object({
  id: z.uuid(),
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  /** Price increase in basis points (600 = +6 %). */
  premiumBps: z.number().int(),
});
export const slotsResponseSchema = z.object({
  date: z.string(),
  slots: z.array(
    z.object({
      startsAt: z.string(),
      endsAt: z.string(),
      available: z.boolean(),
      /** Set when the slot starts inside a Shubh Muhurat window of this puja. */
      muhurat: slotMuhuratSchema.nullable(),
    }),
  ),
});

export const bookingSummarySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  status: z.enum(BOOKING_STATUSES),
  pujaType: z.object({
    slug: z.string(),
    nameEn: z.string(),
    nameHi: z.string(),
    imageUrl: z.string().nullable(),
  }),
  mode: z.enum(BOOKING_MODES),
  scheduledFor: z.string(),
  durationMinutes: z.number().int(),
  city: z.string(),
  totalPaise: z.number().int(),
  createdAt: z.string(),
});

export const refundPreviewSchema = z.object({
  amountPaise: z.number().int(),
  percentBps: z.number().int(),
  rule: z.enum(['none', 'before_assignment', 'after_assignment', 'after_dispatch', 'after_start']),
  capturedPaise: z.number().int(),
  alreadyRefundedPaise: z.number().int(),
  requiresApproval: z.boolean(),
  policyVersion: z.number().int(),
});

export const bookingDetailSchema = bookingSummarySchema.extend({
  address: z
    .object({
      label: z.string(),
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      state: z.string(),
      pincode: z.string(),
    })
    .nullable(),
  familyMember: z.object({ id: z.uuid(), name: z.string(), relation: z.string() }).nullable(),
  sankalpName: z.string().nullable(),
  gotra: z.string().nullable(),
  language: z.string(),
  tier: z.enum(BOOKING_TIERS),
  notes: z.string().nullable(),
  quote: quoteSchema,
  payment: z
    .object({
      status: z.string(),
      method: z.string().nullable(),
      capturedAt: z.string().nullable(),
    })
    .nullable(),
  refunds: z.array(
    z.object({
      id: z.uuid(),
      amountPaise: z.number().int(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
  pandit: z.object({ firstName: z.string() }).nullable(),
  events: z.array(
    z.object({
      event: z.string(),
      fromStatus: z.string().nullable(),
      toStatus: z.string(),
      at: z.string(),
      reason: z.string().nullable(),
    }),
  ),
  canCancel: z.boolean(),
  invoiceAvailable: z.boolean(),
  /** GST credit notes of this booking, oldest first: one per processed refund of an invoiced booking. */
  creditNotes: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      amountPaise: z.number().int(),
      issuedAt: z.string(),
      /** True while the PDF can be downloaded (GET /bookings/:id/credit-notes/:creditNoteId). Always true once issued. */
      available: z.boolean(),
    }),
  ),
  /** Path (relative to the API base) that streams the PDF for the owner; null until the invoice exists. */
  invoiceUrl: z.string().nullable(),
  /** Phase 6a: the door OTP, only while the booking is pandit_assigned / en route / arrived (null otherwise and for admins). */
  doorOtp: z.string().nullable(),
  /** Phase 6b (chat, calls, tracking): safe defaults until slice 6b fills them. */
  chatOpen: z.boolean(),
  callAvailable: z.boolean(),
  tracking: z
    .object({
      enabled: z.boolean(),
      lastPoint: z.object({ lat: z.number(), lng: z.number(), ts: z.string() }).nullable(),
      etaMinutes: z.number().nullable(),
    })
    .nullable(),
  /** Phase 9e: present only when the puja type has an active kit. */
  samagriKit: z
    .object({
      name: z.string(),
      nameEn: z.string(),
      nameHi: z.string(),
      items: z.array(
        z.object({
          nameEn: z.string(),
          nameHi: z.string(),
          qty: z.number().int(),
          unit: z.string(),
        }),
      ),
      status: z.enum(['pending', 'collected']),
    })
    .optional(),
});

/** What the refund policy means for a customer, without the admin-only numbers. Public and cacheable. */
export const publicRefundPolicySchema = z.object({
  freeCancelHoursBefore: z.number().int(),
  beforeAssignmentBps: z.number().int(),
  afterAssignmentBps: z.number().int(),
  afterDispatchBps: z.number().int(),
  afterStartBps: z.number().int(),
  /** True while the business has not confirmed the numbers: the UI must not show them as final. */
  isPlaceholder: z.boolean(),
});

export const bookingListSchema = z.object({
  items: z.array(bookingSummarySchema),
  nextCursor: z.string().nullable(),
});
export const cancelResultSchema = z.object({
  booking: bookingDetailSchema,
  refundPreview: refundPreviewSchema,
});
export const cancelPreviewSchema = z.object({
  canCancel: z.boolean(),
  refundPreview: refundPreviewSchema,
});
export const payOrderSchema = z.object({
  orderId: z.string(),
  keyId: z.string(),
  amountPaise: z.number().int(),
  currency: z.literal('INR'),
  bookingCode: z.string(),
  prefill: z.object({
    name: z.string().nullable(),
    email: z.string().nullable(),
    contact: z.string().nullable(),
  }),
});
export const fakeCaptureResultSchema = z.object({
  outcome: z.enum(['confirmed', 'already_applied', 'refund_queued']),
  booking: bookingDetailSchema,
});

// ----------------------------------------------------------------------------- admin
export const adminBookingListQuerySchema = z.strictObject({
  status: z.enum(BOOKING_STATUSES).optional(),
  q: z.string().trim().max(20).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(BOOKINGS_DEFAULT_LIMIT),
});
export type AdminBookingListQueryInput = z.infer<typeof adminBookingListQuerySchema>;

export const assignBodySchema = z.strictObject({ panditId: z.uuid() });
export type AssignBody = z.infer<typeof assignBodySchema>;

export const adminBookingSummarySchema = bookingSummarySchema.extend({
  customerId: z.uuid(),
  panditId: z.uuid().nullable(),
  cancelledBy: z.string().nullable(),
  cancelReason: z.string().nullable(),
});
export const adminBookingListSchema = z.object({
  items: z.array(adminBookingSummarySchema),
  nextCursor: z.string().nullable(),
});
export const adminBookingDetailSchema = bookingDetailSchema.extend({
  customerId: z.uuid(),
  panditId: z.uuid().nullable(),
  cancelledBy: z.string().nullable(),
  cancelReason: z.string().nullable(),
  payments: z.array(
    z.object({
      id: z.uuid(),
      provider: z.string(),
      status: z.string(),
      amountPaise: z.number().int(),
      providerOrderId: z.string(),
      providerPaymentId: z.string().nullable(),
      capturedAt: z.string().nullable(),
    }),
  ),
  adminEvents: z.array(
    z.object({
      event: z.string(),
      fromStatus: z.string().nullable(),
      toStatus: z.string(),
      at: z.string(),
      reason: z.string().nullable(),
      actorRole: z.string(),
      actorUserId: z.string().nullable(),
      meta: z.record(z.string(), z.unknown()),
    }),
  ),
});

const versionMeta = {
  version: z.number().int(),
  isActive: z.boolean(),
  isPlaceholder: z.boolean(),
  createdAt: z.string(),
  note: z.string().nullable(),
};
export const pricingConfigViewSchema = z.object({ ...versionMeta, data: pricingConfigDataSchema });
export const refundPolicyViewSchema = z.object({ ...versionMeta, data: refundPolicyDataSchema });
export const pricingConfigResponseSchema = z.object({
  active: pricingConfigViewSchema,
  history: z.array(z.object(versionMeta)),
});
export const refundPolicyResponseSchema = z.object({
  active: refundPolicyViewSchema,
  history: z.array(z.object(versionMeta)),
});

/** PUT body: the whole data object, plus the explicit "confirmed by business" tick. */
export const putPricingConfigSchema = z.strictObject({
  data: pricingConfigDataSchema,
  confirmedByBusiness: z.boolean(),
  note: optionalText(300),
});
export type PutPricingConfigBody = z.infer<typeof putPricingConfigSchema>;
export const putRefundPolicySchema = z.strictObject({
  data: refundPolicyDataSchema,
  confirmedByBusiness: z.boolean(),
  note: optionalText(300),
});
export type PutRefundPolicyBody = z.infer<typeof putRefundPolicySchema>;

export const cityBandSchema = z.object({
  id: z.uuid(),
  matchType: z.enum(['pincode_prefix', 'city', 'default']),
  matchValue: z.string(),
  band: z.enum(CITY_BANDS),
  multiplierBps: z.number().int(),
  active: z.boolean(),
});
export const cityBandListSchema = z.object({ items: z.array(cityBandSchema) });
export const createCityBandSchema = cityBandInputSchema;
export const updateCityBandSchema = z
  .strictObject({
    band: z.enum(CITY_BANDS).optional(),
    multiplierBps: z.number().int().min(10_000).max(30_000).optional(),
    active: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, 'nothing to change');
export type UpdateCityBandBody = z.infer<typeof updateCityBandSchema>;

export const festivalSurgeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  multiplierBps: z.number().int(),
  pujaTypeId: z.uuid().nullable(),
  categoryId: z.uuid().nullable(),
  active: z.boolean(),
});
export const festivalSurgeListSchema = z.object({ items: z.array(festivalSurgeSchema) });
export const createFestivalSurgeSchema = festivalSurgeInputSchema;
export const updateFestivalSurgeSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    startsOn: isoDateSchema.optional(),
    endsOn: isoDateSchema.optional(),
    multiplierBps: z.number().int().min(10_000).max(30_000).optional(),
    pujaTypeId: z.uuid().nullable().optional(),
    categoryId: z.uuid().nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, 'nothing to change');
export type UpdateFestivalSurgeBody = z.infer<typeof updateFestivalSurgeSchema>;

// ----------------------------------------------------------------------------- admin: Shubh Muhurat
export const shubhMuhuratSchema = z.object({
  id: z.uuid(),
  pujaTypeId: z.uuid(),
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  startsAt: z.string(),
  endsAt: z.string(),
  premiumBps: z.number().int(),
  active: z.boolean(),
});
export const shubhMuhuratListSchema = z.object({ items: z.array(shubhMuhuratSchema) });
export const shubhMuhuratQuerySchema = z.strictObject({ pujaTypeId: z.uuid().optional() });
export const createShubhMuhuratSchema = shubhMuhuratInputSchema;
export const updateShubhMuhuratSchema = z
  .strictObject({
    nameEn: z.string().trim().min(1).max(120).optional(),
    nameHi: z.string().trim().min(1).max(120).nullable().optional(),
    startsAt: z.iso.datetime({ offset: true }).optional(),
    endsAt: z.iso.datetime({ offset: true }).optional(),
    premiumBps: z.number().int().min(0).max(3000).optional(),
    active: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, 'nothing to change');
export type UpdateShubhMuhuratBody = z.infer<typeof updateShubhMuhuratSchema>;

// ----------------------------------------------------------------------------- admin: payment webhooks (5b)
export const WEBHOOK_STATUSES = ['pending', 'failed', 'dead'] as const;
export const webhookListQuerySchema = z.strictObject({
  status: z.enum(WEBHOOK_STATUSES).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(BOOKINGS_DEFAULT_LIMIT),
});
export type WebhookListQueryInput = z.infer<typeof webhookListQuerySchema>;
export const webhookEventIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.-]{1,100}$/, 'not a webhook event id');
export const webhookEventSchema = z.object({
  eventId: z.string(),
  eventType: z.string(),
  status: z.enum(['pending', 'failed', 'dead', 'processed']),
  receivedAt: z.string(),
  processedAt: z.string().nullable(),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  deadLetteredAt: z.string().nullable(),
});
export const webhookListSchema = z.object({
  items: z.array(webhookEventSchema),
  nextCursor: z.string().nullable(),
});
export const webhookReceiptSchema = z.object({
  status: z.enum(['accepted', 'duplicate']),
});

// ----------------------------------------------------------------------------- admin: refunds (5c)
export const refundListQuerySchema = z.strictObject({
  status: z.enum(REFUND_STATUSES).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(BOOKINGS_DEFAULT_LIMIT),
});
export type RefundListQueryInput = z.infer<typeof refundListQuerySchema>;

export const adminRefundSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid(),
  bookingCode: z.string(),
  amountPaise: z.number().int(),
  reason: z.string().nullable(),
  status: z.enum(REFUND_STATUSES),
  policySnapshot: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export const adminRefundListSchema = z.object({
  items: z.array(adminRefundSchema),
  nextCursor: z.string().nullable(),
});
export const approveRefundBodySchema = z.strictObject({});
export const rejectRefundBodySchema = z.strictObject({ reason: text(500) });
export type RejectRefundBody = z.infer<typeof rejectRefundBodySchema>;
export const manualRefundBodySchema = z.strictObject({
  amountPaise: z.number().int().min(1).max(100_000_000),
  reason: text(500),
});
export type ManualRefundBody = z.infer<typeof manualRefundBodySchema>;

// ----------------------------------------------------------------------------- admin: reconciliation (5c)
export const RECON_KINDS = [
  'captured_at_provider_not_in_db',
  'db_captured_not_at_provider',
  'amount_mismatch',
  'booking_not_confirmed_but_paid',
  'refund_state_mismatch',
  'webhook_unprocessed_over_10m',
] as const;
export const reconMismatchSchema = z.object({
  kind: z.enum(RECON_KINDS),
  bookingId: z.string().nullable(),
  paymentId: z.string().nullable(),
  refundId: z.string().nullable(),
  providerId: z.string().nullable(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
export const reconRunSchema = z.object({
  id: z.uuid(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  windowFrom: z.string(),
  windowTo: z.string(),
  checked: z.number().int(),
  status: z.enum(['running', 'ok', 'mismatches', 'failed']),
  mismatches: z.array(reconMismatchSchema),
  /** Drift the run repaired itself through the idempotent capture path (only on the run that did it). */
  autoFixed: z.number().int().nullable(),
});
export const reconRunListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ReconRunListQuery = z.infer<typeof reconRunListQuerySchema>;
export const reconRunListSchema = z.object({ items: z.array(reconRunSchema) });

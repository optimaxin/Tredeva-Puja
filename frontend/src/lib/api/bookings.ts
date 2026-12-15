/**
 * Customer bookings + payments API (Phase 5). Mirrors docs/PHASE5_CONTRACT.md ("Types",
 * "Customer endpoints", "Error codes") and the real backend (`backend/src/modules/bookings/dto/schemas.ts`,
 * "Implementation notes (5a)"). Where the backend tightened or added a shape, this file follows the
 * backend; "Frontend notes (5d)" records which assumptions matched and which changed.
 *
 * `POST /bookings` and `POST /bookings/:id/pay` require an `Idempotency-Key`; callers pass it
 * (see lib/bookings/idempotency.ts) so a retry of one attempt reuses the same key.
 */
import { IdentityApiError } from "./identity";
import type { BookingSamagriKit } from "./samagri";
import { createBlobGetter, createSender, enc, query, type ApiOptions } from "./send";

export type BookingStatus =
  | "created"
  | "payment_pending"
  | "confirmed"
  | "pandit_assigned"
  | "pandit_en_route"
  | "pandit_arrived"
  | "in_progress"
  | "completed"
  | "reviewed"
  | "cancelled"
  | "refunded"
  | "failed";

export type BookingMode = "offline" | "online";
export type PanditTier = "standard" | "senior";

export interface QuoteLine {
  code:
    | "base"
    | "tier"
    | "urgency"
    | "time_of_day"
    | "festival"
    | "muhurat"
    | "city_band";
  labelEn: string;
  labelHi: string;
  amountPaise: number;
  meta?: Record<string, unknown>;
}

export interface Quote {
  currency: "INR";
  lines: QuoteLine[];
  /** What the customer pays: the lines (`taxablePaise`) plus GST (`gstPaise`) charged on top. */
  totalPaise: number;
  taxablePaise: number;
  gstPaise: number;
  gstBps: number;
  configVersion: number;
  flags: string[];
  expiresAt: string;
}

export interface BookingSummary {
  id: string;
  code: string;
  status: BookingStatus;
  pujaType: { slug: string; nameEn: string; nameHi: string; imageUrl: string | null };
  mode: BookingMode;
  scheduledFor: string;
  durationMinutes: number;
  city: string;
  totalPaise: number;
  createdAt: string;
}

export interface BookingEvent {
  event: string;
  fromStatus: string | null;
  toStatus: string;
  at: string;
  reason: string | null;
}

export interface BookingRefund {
  id: string;
  amountPaise: number;
  status: string;
  createdAt: string;
}

export interface BookingDetail extends BookingSummary {
  address: {
    label: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    pincode: string;
  } | null;
  familyMember: { id: string; name: string; relation: string } | null;
  sankalpName: string | null;
  gotra: string | null;
  language: string;
  tier: PanditTier;
  notes: string | null;
  quote: Quote;
  payment: { status: string; method: string | null; capturedAt: string | null } | null;
  refunds: BookingRefund[];
  /** First name only, and only from `pandit_assigned`. */
  pandit: { firstName: string } | null;
  events: BookingEvent[];
  canCancel: boolean;
  invoiceAvailable: boolean;
  /** API-relative path of the invoice PDF (needs the bearer token); null until the invoice exists. */
  invoiceUrl: string | null;
  // Phase 6 additions (docs/PHASE6_CONTRACT.md, "Customer additions").
  /** The 4-digit door OTP: only while `pandit_assigned | pandit_en_route | pandit_arrived`, else null. */
  doorOtp: string | null;
  chatOpen: boolean;
  callAvailable: boolean;
  tracking: BookingTracking | null;
  /** Phase 9e: the puja's samagri kit; absent when the puja has none. */
  samagriKit?: BookingSamagriKit;
}

/** `BookingDetail.tracking`. `ts` of the last point is an ISO string (backend `detail-extras.ts`). */
export interface BookingTracking {
  enabled: boolean;
  lastPoint: { lat: number; lng: number; ts: string } | null;
  etaMinutes: number | null;
}

export interface Slot {
  startsAt: string;
  endsAt: string;
  /** A boolean only: the number of pandits is never exposed. */
  available: boolean;
  /** Set when the slot starts inside a Shubh Muhurat window of this puja (priced `premiumBps` higher). */
  muhurat: SlotMuhurat | null;
}

export interface SlotMuhurat {
  id: string;
  nameEn: string;
  nameHi: string | null;
  /** Price increase in basis points: 600 = +6 %. */
  premiumBps: number;
}

export interface SlotsResponse {
  date: string;
  slots: Slot[];
}

export interface QuoteInput {
  pujaTypeId: string;
  mode: BookingMode;
  scheduledFor: string;
  addressId?: string;
  tier?: PanditTier;
}

export interface CreateBookingInput extends QuoteInput {
  familyMemberId?: string;
  sankalpName?: string;
  gotra?: string;
  language: string;
  notes?: string;
}

/** `keyId` the backend's dev FakePaymentProvider returns (`FAKE_PROVIDER_KEY_ID`). */
export const FAKE_PROVIDER_KEY_ID = "rzp_fake_dev_key";

/** POST /bookings/:id/pay. `keyId === FAKE_PROVIDER_KEY_ID` marks the dev provider (see isFakeOrder). */
export interface PayOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: string;
  bookingCode: string;
  /** Each field is null when the customer has none on file. */
  prefill?: { name: string | null; email: string | null; contact: string | null };
}

export interface VerifyPaymentInput {
  bookingId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export type RefundRule =
  "none" | "before_assignment" | "after_assignment" | "after_dispatch" | "after_start";

/** What a cancel would refund right now (backend `refundPreviewSchema`). */
export interface RefundPreview {
  /** The refund, in paise. */
  amountPaise: number;
  /** The share of the captured amount, in basis points (10000 = 100 %). */
  percentBps: number;
  rule: RefundRule;
  /** Total captured. 0 when nothing was paid yet. */
  capturedPaise: number;
  alreadyRefundedPaise: number;
  /** True when the refund is above the admin-approval threshold and waits for approval. */
  requiresApproval: boolean;
  policyVersion: number;
}

/** GET /bookings/refund-policy (public). Percentages are basis points. */
export interface RefundPolicy {
  freeCancelHoursBefore: number;
  beforeAssignmentBps: number;
  afterAssignmentBps: number;
  afterDispatchBps: number;
  afterStartBps: number;
  /** True until the business confirms the numbers: do not show them as final. */
  isPlaceholder: boolean;
}

/** GET /bookings/:id/cancel-preview. */
export interface CancelPreview {
  canCancel: boolean;
  refundPreview: RefundPreview;
}

export interface CancelResult {
  booking: BookingDetail;
  refundPreview: RefundPreview;
}

export interface BookingListQuery {
  status?: BookingStatus;
  cursor?: string | null;
  limit?: number;
}

export interface BookingPage {
  items: BookingSummary[];
  nextCursor: string | null;
}

export const isFakeOrder = (order: Pick<PayOrder, "keyId">): boolean =>
  order.keyId === FAKE_PROVIDER_KEY_ID;

/** POST /payments/fake/capture (dev only). `refund_queued`: the booking was already cancelled or failed. */
export type FakeCaptureOutcome = "confirmed" | "already_applied" | "refund_queued";
export interface FakeCaptureResult {
  outcome: FakeCaptureOutcome;
  booking: BookingDetail;
}

/** The error code of a thrown value, or undefined. */
export const errorCode = (error: unknown): string | undefined =>
  error instanceof IdentityApiError ? error.code : undefined;

/** `details.quote` of a 409 QUOTE_EXPIRED from `pay` (the new quote, also stored on the booking). */
export function quoteFromDetails(details: unknown): Quote | null {
  if (!details || typeof details !== "object") return null;
  const quote = (details as { quote?: unknown }).quote;
  return quote && typeof quote === "object" && "totalPaise" in quote
    ? (quote as Quote)
    : null;
}

export function createBookingsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const getBlob = createBlobGetter(options);
  const key = (idempotencyKey: string) => ({ "Idempotency-Key": idempotencyKey });
  return {
    slots: (params: {
      pujaTypeId: string;
      mode: BookingMode;
      date: string;
      addressId?: string;
    }) => send<SlotsResponse>("GET", `/bookings/slots${query(params)}`),
    quote: (input: QuoteInput) => send<Quote>("POST", "/bookings/quote", { json: input }),
    create: (input: CreateBookingInput, idempotencyKey: string) =>
      send<BookingDetail>("POST", "/bookings", { json: input }, key(idempotencyKey)),
    pay: (bookingId: string, idempotencyKey: string) =>
      send<PayOrder>(
        "POST",
        `/bookings/${enc(bookingId)}/pay`,
        { json: {} },
        key(idempotencyKey),
      ),
    verify: (input: VerifyPaymentInput) =>
      send<BookingDetail>("POST", "/payments/verify", { json: input }),
    /**
     * Dev only (FakePaymentProvider; 404 with any other provider). Exactly one of `bookingId` /
     * `orderId`. Answers `{ outcome, booking }`; there are no razorpay signature fields in fake mode.
     */
    fakeCapture: (input: { bookingId: string } | { orderId: string }) =>
      send<FakeCaptureResult>("POST", "/payments/fake/capture", { json: input }),
    list: (params: BookingListQuery = {}) =>
      send<BookingPage>(
        "GET",
        `/bookings${query({
          status: params.status,
          cursor: params.cursor,
          limit: params.limit,
        })}`,
      ),
    get: (id: string) => send<BookingDetail>("GET", `/bookings/${enc(id)}`),
    cancelPreview: (id: string) =>
      send<CancelPreview>("GET", `/bookings/${enc(id)}/cancel-preview`),
    cancel: (id: string, reason: string) =>
      send<CancelResult>("POST", `/bookings/${enc(id)}/cancel`, { json: { reason } }),
    /** `path` is `BookingDetail.invoiceUrl` (API-relative); the PDF needs the bearer token. */
    invoice: (path: string) => getBlob(path),
    refundPolicy: () => send<RefundPolicy>("GET", "/bookings/refund-policy"),
  };
}

export type BookingsApi = ReturnType<typeof createBookingsApi>;

export const bookingsApi: BookingsApi = createBookingsApi();

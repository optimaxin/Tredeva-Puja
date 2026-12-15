/**
 * Phase 7 types (temples, chadawa, temple pujas, admin). The single place where response shapes are
 * defined. Temples, offerings, chadawa and the admin temple/chadawa/config endpoints (slice 7a) mirror
 * the real backend DTOs (`backend/src/modules/{temples,chadawa,temple-pujas,settlements}`, `dto/schemas.ts`
 * and `*-view.ts`), slices 7a and 7b. All amounts are integer paise.
 */

// ---------------------------------------------------------------------------------------
// Public temples (7a). Decision 13: no bank, registration-document or linked-account fields.
// ---------------------------------------------------------------------------------------

/** GET /temples and GET /temples/:slug (public; no bank, registration number, linked account or commission). */
export interface TempleSummary {
  id: string;
  slug: string;
  name: string;
  nameHi: string | null;
  /** The trust's legal name. */
  legalName: string;
  city: string;
  state: string;
  deitySlugs: string[];
  description: string | null;
  descriptionHi: string | null;
  /** https URLs. Not rendered yet. */
  images: string[];
  latitude: number | null;
  longitude: number | null;
}

export type TempleDetail = TempleSummary;

/** GET /temples?city=&deity=&q=&cursor= */
export interface TemplePage {
  items: TempleSummary[];
  nextCursor: string | null;
}

/** GET /temples/:slug/offerings. `amountPaise === null` marks a custom amount inside min..max. */
export interface Offering {
  id: string;
  slug: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  amountPaise: number | null;
  minPaise: number;
  maxPaise: number;
}

/** `{ items }`. */
export interface OfferingList {
  items: Offering[];
}

// ---------------------------------------------------------------------------------------
// Chadawa (7a)
// ---------------------------------------------------------------------------------------

export interface ChadawaQuoteInput {
  templeId: string;
  offeringId: string;
  /** Only for a custom-amount offering (a fixed one omits it or sends the same amount). */
  amountPaise?: number;
  /** One string, up to 300 characters (see lib/temples/sankalp.ts). */
  sankalpNames?: string;
}

/** POST /chadawa/quotes (200). `QUOTE_EXPIRED` from `pay` carries a fresh one in `details.quote`. */
export interface ChadawaQuote {
  quoteId: string;
  offeringPaise: number;
  /** The convenience fee, GST inclusive. */
  feePaise: number;
  /** The GST already inside `feePaise` (never added to the offering). */
  feeGstPaise: number;
  totalPaise: number;
  currency: "INR";
  expiresAt: string;
}

/** POST /chadawa/quotes/:id/pay and (7b) POST /temple-bookings/:id/pay. */
export interface SplitOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: string;
  reference: string;
  prefill?: { name: string | null; email: string | null; contact: string | null };
}

export interface ChadawaVerifyInput {
  quoteId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export type ChadawaStatus = "created" | "paid" | "failed" | "refunded";
export type TransferStatus = "pending" | "processed" | "failed" | "reversed";

/** What the devotee sees: no transfer, provider ids or refund internals. `url` is API-relative. */
export interface ChadawaView {
  id: string;
  /** TC-XXXXXX */
  reference: string;
  status: ChadawaStatus;
  temple: { id: string; slug: string; name: string; nameHi: string | null };
  offering: { id: string; name: string; nameHi: string | null };
  offeringPaise: number;
  feePaise: number;
  totalPaise: number;
  currency: "INR";
  /** The names as one string (comma separated), or null. */
  sankalpNames: string | null;
  paidAt: string | null;
  createdAt: string;
  /** `available` is true once the PDF exists. Whether it was e-mailed is admin-only. */
  receipt: { available: boolean; number: string | null; url: string | null };
}

export interface ChadawaPage {
  items: ChadawaView[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------------------
// Temple pujas and bookings (7b)
// ---------------------------------------------------------------------------------------

export const VIEWING_MODES = ["live", "in_person", "recording"] as const;
export type ViewingMode = (typeof VIEWING_MODES)[number];

/** GET /temples/:slug/pujas -> `{ items }` (active pujas of a bookable temple; name comes from the catalog puja type). */
export interface TemplePuja {
  id: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  pricePaise: number;
  viewingModes: ViewingMode[];
  capacity: number;
}

export interface TemplePujaList {
  items: TemplePuja[];
}

/**
 * GET /temple-pujas/:id/slots?from=&to= (IST dates or ISO instants; default the next 60 days, at most 180). A public
 * slot never carries a stream or recording link. `closed` = closed by the temple or already started; `full` = no seat
 * left (held seats count as taken). Every viewing mode consumes a seat.
 */
export interface TempleSlot {
  id: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  /** Seats still free (capacity minus booked and held). */
  seatsLeft: number;
  status: "open" | "full" | "closed";
}

export interface TempleSlotList {
  items: TempleSlot[];
}

export interface BookSlotInput {
  viewingMode: ViewingMode;
  sankalpNames?: string[];
}

export type TempleBookingStatus =
  "held" | "confirmed" | "cancelled" | "refunded" | "expired";

/**
 * What book, verify and `GET /me/temple-bookings[/:id]` answer. A held booking whose deadline passed already reads
 * `expired` (before the release job runs); `holdExpiresAt` is set only while `held`. The stream and recording links
 * are the API's decision (decision 10): only to the booker of a confirmed booking, inside the window, else null.
 */
export interface TempleBookingView {
  id: string;
  /** TB-XXXXXX */
  reference: string;
  status: TempleBookingStatus;
  viewingMode: ViewingMode;
  temple: { id: string; slug: string; name: string; nameHi: string | null; city: string };
  puja: { id: string; name: string; nameHi: string | null };
  slot: { id: string; startsAt: string; endsAt: string };
  pricePaise: number;
  /** One comma-joined string, or null. */
  sankalpNames: string | null;
  /** Set only while `held`: the seat is released at this time. */
  holdExpiresAt: string | null;
  /** The normalised embed URL, only for a live, confirmed booking from 30 min before to 3 h after the slot; else null. */
  streamUrl: string | null;
  /** Recording mode only, after the slot has ended; else null. */
  recordingUrl: string | null;
  createdAt: string;
}

export interface TempleBookingPage {
  items: TempleBookingView[];
  nextCursor: string | null;
}

export interface TempleBookingVerifyInput {
  bookingId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

// ---------------------------------------------------------------------------------------
// Admin (7a / 7b)
// ---------------------------------------------------------------------------------------

export type TempleStatus = "draft" | "onboarding" | "active" | "suspended";
export type LinkedAccountStatus =
  | "not_started"
  | "created"
  | "needs_clarification"
  | "under_review"
  | "activated"
  | "rejected"
  | "suspended";

/** The five onboarding steps the API reports (`onboarding.steps`, and `details.missing` of TEMPLE_NOT_READY). */
export const ONBOARDING_STEPS = [
  "registration_no",
  "trust_document",
  "bank_verified",
  "video_verified",
  "linked_account",
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** GET /admin/temples row: the public fields plus these. (No linked account state on a list row.) */
export interface AdminTempleSummary extends TempleSummary {
  registrationNo: string | null;
  commissionBps: number;
  status: TempleStatus;
  createdAt: string;
  updatedAt: string;
}

/** POST /admin/temples and PATCH body fields (the API takes more; `images`, `latitude`, `longitude` are not edited here yet). */
export interface TempleFields {
  slug: string;
  name: string;
  nameHi: string | null;
  legalName: string;
  registrationNo: string | null;
  city: string;
  /** One of the 36 states and union territories (lib/india-states.ts). */
  state: string;
  deitySlugs: string[];
  description: string | null;
  descriptionHi: string | null;
  commissionBps: number;
}

/** GET /admin/temples/:id/linked-account, and the answer of create / refresh. */
export interface LinkedAccount {
  status: LinkedAccountStatus;
  /** Provider requirements, already sanitised. Absent when there is no account. */
  statusDetail?: string | null;
  providerAccountId?: string;
  providerProductId?: string | null;
  /** False until the settlement bank account was sent: POST linked-account again to resume. */
  settlementSubmitted?: boolean;
  lastSyncedAt?: string | null;
}

/**
 * The onboarding as the admin sees it (the answer of document upload, bank, bank/verify and video-verification, and
 * `onboarding` of the temple detail). The bank number is never in it: last four digits, IFSC and holder name only.
 */
export interface TempleOnboarding {
  steps: Record<OnboardingStep, boolean>;
  missing: OnboardingStep[];
  document: {
    kind: string | null;
    mime: string | null;
    uploadedAt: string | null;
    uploadedBy: string | null;
  };
  bank: {
    onFile: boolean;
    holderName: string | null;
    ifsc: string | null;
    last4: string | null;
    updatedAt: string | null;
    verifiedAt: string | null;
    verifiedBy: string | null;
  };
  video: { notes: string | null; verifiedAt: string | null; verifiedBy: string | null };
  activatedAt: string | null;
  activatedBy: string | null;
  linkedAccount: LinkedAccount;
}

/** GET /admin/temples/:id, and the answer of create, update, activate and suspend. */
export interface AdminTempleDetail extends AdminTempleSummary {
  onboarding: TempleOnboarding;
}

export interface AdminTemplePage {
  items: AdminTempleSummary[];
  nextCursor: string | null;
}

/** PUT /admin/temples/:id/bank. `accountNumber` (5 to 20 digits) is write-only. */
export interface BankInput {
  holderName: string;
  ifsc: string;
  accountNumber: string;
}

export const DOCUMENT_KINDS = [
  "trust_deed",
  "registration_certificate",
  "society_certificate",
  "other",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Razorpay `business_type` values the API accepts. */
export const BUSINESS_TYPES = [
  "trust",
  "society",
  "ngo",
  "educational_institutes",
  "not_yet_registered",
  "public_limited",
  "private_limited",
  "partnership",
  "llp",
  "proprietorship",
  "individual",
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** POST /admin/temples/:id/linked-account (all of it is needed on every call, also when resuming). */
export interface LinkedAccountInput {
  email: string;
  /** Digits only, 8 to 15. */
  phone: string;
  contactName: string;
  businessType: BusinessType;
  category: string;
  subcategory: string;
  address: {
    street1: string;
    street2?: string;
    city: string;
    state: string;
    postalCode: string;
  };
  pan?: string;
  gst?: string;
  stakeholder?: {
    name: string;
    email: string;
    percentageOwnership?: number;
    phone?: string;
    pan?: string;
  };
}

/** The public offering plus these (GET /admin/temples/:id/offerings -> `{ items }`). */
export interface AdminOffering extends Offering {
  isActive: boolean;
  sort: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Create/update body. A FIXED offering sends only `amountPaise` (min = max = amount on the server); a CUSTOM one sends
 * `amountPaise: null` with `minPaise` and `maxPaise`.
 */
export interface AdminOfferingFields {
  slug: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  amountPaise: number | null;
  minPaise?: number;
  maxPaise?: number;
  isActive: boolean;
  sort: number;
}

/** `chadawa_config.data` (GET|PUT /admin/chadawa/config, permission `temples.manage`). */
export interface ChadawaConfigData {
  feeBps: number;
  feeMinPaise: number;
  feeMaxPaise: number;
  gstOnFeeBps: number;
  minOfferingPaise: number;
  maxOfferingPaise: number;
  /**
   * Printed at the bottom of every receipt issued while this version is active (1 to 600 characters). Absent: the
   * receipt uses the conservative default wording. Older versions do not have it.
   */
  receiptTaxNote?: string;
  /** INTERNAL record of the tax decision (who confirmed, when, reference; up to 1000 characters). Never printed or sent. */
  taxNotes?: string;
}

/** GET /admin/chadawa[/:id] (`chadawa.manage`): the devotee view plus the money trail; no contact details. */
export interface AdminChadawaRow extends ChadawaView {
  userId: string;
  templeId: string;
  feeGstPaise: number;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  method: string | null;
  failureCode: string | null;
  transfer: {
    accountId: string | null;
    transferId: string | null;
    amountPaise: number;
    status: TransferStatus;
    error: string | null;
    reversedPaise: number;
  };
  refund: {
    refundedPaise: number;
    reason: string | null;
    providerRefundId: string | null;
    /** Why a refund was not issued (e.g. the reversal failed). */
    error: string | null;
    refundedAt: string | null;
    refundedBy: string | null;
  };
  /** When the receipt e-mail was sent; null when it was not (yet). */
  receiptEmailedAt: string | null;
}

export interface AdminChadawaPage {
  items: AdminChadawaRow[];
  nextCursor: string | null;
}

export interface AdminTemplePuja {
  id: string;
  /** The catalog puja type; a type can be offered once per temple (409 TEMPLE_PUJA_EXISTS). */
  pujaTypeId: string;
  /** `name` and `nameHi` come from the catalog puja type. */
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  pricePaise: number;
  viewingModes: ViewingMode[];
  capacity: number;
  isActive: boolean;
}

export interface AdminTemplePujaFields {
  pujaTypeId: string;
  pricePaise: number;
  viewingModes: ViewingMode[];
  capacity: number;
  description: string | null;
  descriptionHi?: string | null;
  isActive: boolean;
}

export interface AdminSlot {
  id: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  booked: number;
  /** The link as normalised by the server (an embed URL), or null. */
  streamUrl: string | null;
  recordingUrl: string | null;
  /** `cancelled` appears in responses only; it cannot be set from here. */
  status: "open" | "closed" | "cancelled";
}

export interface AdminSlotFields {
  startsAt: string;
  endsAt: string;
  capacity: number;
  /** Raw pasted URL; the server validates and normalises it (422 STREAM_URL_REJECTED). */
  streamUrl: string | null;
  /** Same allowlist as the stream (YouTube or the LiveKit host only), else 422 STREAM_URL_REJECTED. */
  recordingUrl: string | null;
  status: "open" | "closed";
}

/** GET /admin/settlements?temple=&from=&to= (permission `temples.settlement`). Numbers come from the transaction tables only. */
export interface SettlementLine {
  kind: "chadawa" | "temple_puja";
  reference: string;
  at: string;
  /** What the customer paid. */
  grossPaise: number;
  /** Convenience fee kept by Trideva (chadawa) or commission (temple puja). */
  retainedPaise: number;
  transferredPaise: number;
  refundedPaise: number;
  transferStatus: TransferStatus;
  /** Chadawa lines only: the GST inside the fee. Temple puja lines have none. */
  feeGstPaise?: number;
}

export interface SettlementReport {
  temple: { id: string; name: string };
  from: string;
  to: string;
  totals: {
    chadawaCount: number;
    offeringsCapturedPaise: number;
    transferredPaise: number;
    refundedPaise: number;
    feesKeptPaise: number;
    /** The GST inside `feesKeptPaise`: chadawa fees only (a temple puja has no GST column). */
    feeGstPaise: number;
    pujaGrossPaise: number;
    commissionPaise: number;
    netTransferredPaise: number;
  };
  lines: SettlementLine[];
  /** Transactions whose transfer is not `processed` after 48 h. */
  drift: {
    kind: "chadawa" | "temple_puja";
    reference: string;
    transferStatus: TransferStatus;
    capturedAt: string;
  }[];
}

/** GET /admin/temples-lookup: id and name only, for filters. Any one of temples.manage, temples.settlement, chadawa.manage. */
export interface TempleLookup {
  items: { id: string; name: string }[];
}

/** POST /payments/fake/capture { orderId } (dev FakePaymentProvider only): works for chadawa and temple orders. */
export interface FakeCaptureAnswer {
  owner: string;
  outcome: string;
  reference: string;
}

/** GET /admin/temple-bookings[/:id] (`temples.manage`): the booker's view plus the money trail; never the stream link. */
export interface AdminTempleBooking extends Omit<
  TempleBookingView,
  "streamUrl" | "recordingUrl"
> {
  userId: string;
  templeId: string;
  commissionBps: number;
  commissionPaise: number;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  method: string | null;
  failureCode: string | null;
  capturedAt: string | null;
  cancelReason: string | null;
  transfer: {
    accountId: string | null;
    transferId: string | null;
    amountPaise: number;
    status: TransferStatus;
    error: string | null;
    reversedPaise: number;
  };
  refund: {
    refundedPaise: number;
    reason: string | null;
    providerRefundId: string | null;
    error: string | null;
    refundedAt: string | null;
    refundedBy: string | null;
  };
}

export interface AdminTempleBookingPage {
  items: AdminTempleBooking[];
  nextCursor: string | null;
}

/**
 * Discovery + booking-extras API shapes. Mirrors frontend/src/lib/{catalog,temples,library,subscriptions}/types.ts and
 * frontend/src/lib/api/identity.ts (the web app is the reference; keep in sync when the backend changes).
 */
import type { PujaSummary } from "./types";

export type { PujaSummary };

// ---- Catalog ------------------------------------------------------------------------------------------------------
export interface FestivalSummary {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  /** YYYY-MM-DD */
  startsOn: string;
  endsOn: string;
  imageUrl: string | null;
}
export interface Festival extends FestivalSummary {
  pujas: PujaSummary[];
}

export interface PujaFilter {
  category?: string;
  deity?: string;
  mode?: "offline" | "online";
}

// ---- Family members (booking details step) ------------------------------------------------------------------------
export interface FamilyMember {
  id: string;
  name: string;
  relation: string;
  gotra: string | null;
  dateOfBirth: string | null;
  nakshatra: string | null;
  createdAt: string;
}

// ---- Temples (7a) -------------------------------------------------------------------------------------------------
export interface TempleSummary {
  id: string;
  slug: string;
  name: string;
  nameHi: string | null;
  legalName: string;
  city: string;
  state: string;
  deitySlugs: string[];
  description: string | null;
  descriptionHi: string | null;
  images: string[];
  latitude: number | null;
  longitude: number | null;
}
export type TempleDetail = TempleSummary;
export interface TemplePage {
  items: TempleSummary[];
  nextCursor: string | null;
}

export interface Offering {
  id: string;
  slug: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  /** null = the customer picks the amount, within minPaise..maxPaise. */
  amountPaise: number | null;
  minPaise: number;
  maxPaise: number;
}

export interface ChadawaQuoteInput {
  templeId: string;
  offeringId: string;
  amountPaise?: number;
  sankalpNames?: string;
}
export interface ChadawaQuote {
  quoteId: string;
  offeringPaise: number;
  feePaise: number;
  feeGstPaise: number;
  totalPaise: number;
  currency: "INR";
  expiresAt: string;
}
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
export interface ChadawaView {
  id: string;
  reference: string;
  status: ChadawaStatus;
  temple: { id: string; slug: string; name: string; nameHi: string | null };
  offering: { id: string; name: string; nameHi: string | null };
  offeringPaise: number;
  feePaise: number;
  totalPaise: number;
  currency: "INR";
  sankalpNames: string | null;
  paidAt: string | null;
  createdAt: string;
}
export interface ChadawaPage {
  items: ChadawaView[];
  nextCursor: string | null;
}

export type ViewingMode = "live" | "in_person" | "recording";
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
export interface TempleSlot {
  id: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  seatsLeft: number;
  status: "open" | "full" | "closed";
}
export interface BookSlotInput {
  viewingMode: ViewingMode;
  sankalpNames?: string[];
}
export type TempleBookingStatus = "held" | "confirmed" | "cancelled" | "refunded" | "expired";
export interface TempleBookingView {
  id: string;
  reference: string;
  status: TempleBookingStatus;
  viewingMode: ViewingMode;
  temple: { id: string; slug: string; name: string; nameHi: string | null; city: string };
  puja: { id: string; name: string; nameHi: string | null };
  slot: { id: string; startsAt: string; endsAt: string };
  pricePaise: number;
  sankalpNames: string | null;
  holdExpiresAt: string | null;
  streamUrl: string | null;
  recordingUrl: string | null;
  createdAt: string;
}
export interface TempleBookingVerifyInput {
  bookingId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}
export interface FakeCaptureAnswer {
  [k: string]: unknown;
}

// ---- Library (8b) -------------------------------------------------------------------------------------------------
export type Difficulty = "beginner" | "intermediate" | "advanced";
export const DIFFICULTIES: readonly Difficulty[] = ["beginner", "intermediate", "advanced"];
export type VideoAccess = "free" | "premium";
export const VIDEO_ACCESS: readonly VideoAccess[] = ["free", "premium"];

export interface TaxonRef {
  slug: string;
  nameEn: string;
  nameHi: string;
}
export interface VideoCard {
  slug: string;
  titleEn: string;
  titleHi: string;
  posterUrl: string | null;
  durationSeconds: number;
  difficulty: Difficulty;
  access: VideoAccess;
  deity?: TaxonRef;
  pujaTypeSlug?: string;
  festival?: TaxonRef;
  progress?: { positionMs: number; completed: boolean };
}
export interface StepMarker {
  id: string;
  startMs: number;
  endMs?: number;
  titleEn: string;
  titleHi: string;
}
export interface MantraMarker {
  id: string;
  startMs: number;
  endMs: number;
  textHi: string;
  textEn?: string;
  transliteration?: string;
}
export interface VideoDetail extends VideoCard {
  descriptionEn: string;
  descriptionHi: string;
  publishedAt?: string | null;
  markers: { steps: StepMarker[]; mantras: MantraMarker[] };
}
export interface VideoPage {
  items: VideoCard[];
  nextCursor: string | null;
}
export interface RelatedAnswer {
  items: VideoCard[];
  upsell: { bookLive?: { pujaTypeSlug: string }; samagri?: { pujaTypeSlug: string } };
}
export interface Bookmark {
  id: string;
  positionMs: number;
  label: string | null;
  createdAt?: string;
}

// ---- Subscriptions (8c) -------------------------------------------------------------------------------------------
export type PlanPeriod = "monthly" | "yearly";
export interface Plan {
  code: string;
  period: PlanPeriod;
  amountPaise: number;
  currency: string;
  perks: string[];
}
export interface SubscriptionView {
  id: string;
  planCode: string;
  period?: PlanPeriod;
  amountPaise?: number;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtCycleEnd?: boolean;
}
export interface MySubscription {
  premium: boolean;
  subscription?: SubscriptionView;
  source: "subscription" | "grant" | null;
  currentPeriodEnd?: string;
}
export interface CreatedSubscription {
  subscriptionId: string;
  providerSubscriptionId: string;
  keyId: string;
}
export interface CheckoutPayment {
  razorpayPaymentId: string;
  razorpaySubscriptionId: string;
  razorpaySignature: string;
}

// ---- Kit verification (public) ------------------------------------------------------------------------------------
export interface KitItem {
  nameEn: string;
  nameHi: string;
  qty: number;
  unit: string;
}
export interface VerifiedKit {
  status: "VALID";
  kit: { name: string; nameEn: string; nameHi: string; items: KitItem[] };
  pickupPoint: { city: string };
  issuedAt: string;
}
export type VerifyResult = { valid: true; data: VerifiedKit } | { valid: false };

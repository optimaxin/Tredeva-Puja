/**
 * Account-side API shapes. Mirrors frontend/src/lib/api/{identity,reviews,rewards,subscriptions,live,whatsapp,temples}.ts
 * and frontend/src/lib/subscriptions/types.ts, frontend/src/lib/temples/types.ts (the web app is the reference).
 */
export const MAX_ADDRESSES = 20;
export const MAX_FAMILY_MEMBERS = 30;
export const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const ADDRESS_LIMITS = { label: 40, line1: 200, line2: 200, landmark: 120, city: 80, state: 80 } as const;
export const FAMILY_LIMITS = { name: 100, gotra: 60, nakshatra: 40 } as const;
export const DISPLAY_NAME_MAX = 80;
export const CANCEL_REASON_MAX = 500;
export const REVIEW_TEXT_MAX = 1000;
/** Backend `REVIEW_WINDOW_MS`: 14 days from `completed_at`. */
export const REVIEW_WINDOW_DAYS = 14;

export const FAMILY_RELATIONS = ["self", "spouse", "father", "mother", "son", "daughter", "brother", "sister", "grandparent", "other"] as const;
export type FamilyRelation = (typeof FAMILY_RELATIONS)[number];

export interface FamilyMember {
  id: string;
  name: string;
  relation: FamilyRelation;
  gotra: string | null;
  /** YYYY-MM-DD */
  dateOfBirth: string | null;
  nakshatra: string | null;
  createdAt: string;
}
export type FamilyMemberInput = Omit<FamilyMember, "id" | "createdAt">;

export interface AddressFull {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt?: string;
}
export type AddressPayload = Omit<AddressFull, "id" | "createdAt" | "isDefault"> & { isDefault?: boolean };
export type GeocodeInput = Pick<AddressPayload, "line1" | "line2" | "landmark" | "city" | "state" | "pincode">;
export interface GeocodeAnswer {
  found: boolean;
  latitude: number | null;
  longitude: number | null;
  precision?: "address" | "street" | "area" | null;
  approximate: boolean;
}
export interface PincodeInfo {
  pincode: string;
  state: string | null;
  district: string | null;
  places: string[];
}

export interface UpdateMeInput {
  displayName?: string;
  locale?: "en" | "hi";
}

export interface ReviewTag {
  key: string;
  labelEn: string;
  labelHi: string;
}
export interface ReviewView {
  id: string;
  bookingId: string;
  rating: number;
  tags: string[];
  text: string | null;
  status: "published" | "hidden";
  createdAt: string;
}
export interface CreateReviewInput {
  rating: number;
  tags: string[];
  text?: string;
}

export interface LoyaltyEntry {
  id: string;
  points: number;
  reason: string;
  refType: string;
  createdAt: string;
}
export interface MyLoyalty {
  items: LoyaltyEntry[];
  nextCursor: string | null;
  balance: number;
}
export interface MyReferral {
  code: string;
  shareText: string;
  rewardPoints: number;
  stats: { total: number; rewarded: number; pointsEarned: number };
  referredByMe: boolean;
}

export type PlanPeriod = "monthly" | "yearly";
export interface Plan {
  code: string;
  period: PlanPeriod;
  amountPaise: number;
  currency: string;
  perks: string[];
}
export type SubscriptionStatus = "created" | "authenticated" | "active" | "pending" | "halted" | "cancelled" | "completed" | "paused";
export interface SubscriptionView {
  id: string;
  planCode: string;
  period?: PlanPeriod;
  amountPaise?: number;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  cancelAtCycleEnd?: boolean;
  startedAt?: string | null;
  cancelledAt?: string | null;
}
export interface MySubscription {
  premium: boolean;
  subscription?: SubscriptionView;
  source: "subscription" | "grant" | null;
  currentPeriodEnd?: string;
}
export interface CheckoutPayment {
  razorpayPaymentId: string;
  razorpaySubscriptionId: string;
  razorpaySignature: string;
}
export interface CreatedSubscription {
  subscriptionId: string;
  providerSubscriptionId: string;
  keyId: string;
}
export interface SubscriptionCharge {
  id: string;
  amountPaise: number;
  currency: string;
  status: string;
  paidAt: string | null;
}
export interface ChargeList {
  items: SubscriptionCharge[];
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
  receipt: { available: boolean; number: string | null; url: string | null };
}
export interface ChadawaPage {
  items: ChadawaView[];
  nextCursor: string | null;
}

export type TempleBookingStatus = "held" | "confirmed" | "cancelled" | "refunded" | "expired";
export type ViewingMode = "live" | "in_person" | "recording";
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
export interface TempleBookingPage {
  items: TempleBookingView[];
  nextCursor: string | null;
}

export type LiveState = "scheduled" | "open" | "live" | "ended" | "failed";
export type RecordingState = "none" | "starting" | "recording" | "processing" | "ready" | "failed" | "deleted";
export interface LiveInfo {
  state: LiveState;
  opensAt: string | null;
  closesAt: string | null;
  canJoin: boolean;
  room: string;
  recording: { enabled: boolean; customerConsent: boolean; panditConsent: boolean; state: RecordingState };
}

export interface WhatsappConsent {
  available: boolean;
  hasVerifiedPhone: boolean;
  status: "opted_in" | "opted_out" | "none";
  changedAt: string | null;
}

export interface BookingSamagriKit {
  status: "pending" | "collected";
  nameEn: string;
  nameHi: string;
  items: { nameEn: string; nameHi: string; qty: number; unit: string }[];
}

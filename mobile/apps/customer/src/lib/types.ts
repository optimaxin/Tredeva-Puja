/**
 * Customer API shapes. Mirrors frontend/src/lib/api/{bookings,conversation,notifications,identity}.ts and
 * frontend/src/lib/catalog/types.ts (the web app is the reference; keep in sync when the backend changes).
 */
export type BookingStatus =
  | "created" | "payment_pending" | "confirmed" | "pandit_assigned" | "pandit_en_route" | "pandit_arrived"
  | "in_progress" | "completed" | "reviewed" | "cancelled" | "refunded" | "failed";
export type BookingMode = "offline" | "online";
export type PanditTier = "standard" | "senior";

export interface QuoteLine {
  code: string;
  labelEn: string;
  labelHi: string;
  amountPaise: number;
}
export interface Quote {
  currency: "INR";
  lines: QuoteLine[];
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
export interface BookingTracking {
  enabled: boolean;
  lastPoint: { lat: number; lng: number; ts: string } | null;
  etaMinutes: number | null;
}
export interface BookingDetail extends BookingSummary {
  address: { label: string; line1: string; line2: string | null; city: string; state: string; pincode: string } | null;
  familyMember: { id: string; name: string; relation: string } | null;
  sankalpName: string | null;
  gotra: string | null;
  language: string;
  tier: PanditTier;
  notes: string | null;
  quote: Quote;
  payment: { status: string; method: string | null; capturedAt: string | null } | null;
  refunds: { id: string; amountPaise: number; status: string; createdAt: string }[];
  pandit: { firstName: string } | null;
  events: BookingEvent[];
  canCancel: boolean;
  invoiceAvailable: boolean;
  invoiceUrl: string | null;
  doorOtp: string | null;
  chatOpen: boolean;
  callAvailable: boolean;
  tracking: BookingTracking | null;
}
export interface BookingPage {
  items: BookingSummary[];
  nextCursor: string | null;
}

export interface Slot {
  startsAt: string;
  endsAt: string;
  available: boolean;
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
export interface PayOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: string;
  bookingCode: string;
  prefill?: { name: string | null; email: string | null; contact: string | null };
}
export interface VerifyPaymentInput {
  bookingId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}
export interface RefundPreview {
  amountPaise: number;
  percentBps: number;
  rule: string;
  capturedPaise: number;
  alreadyRefundedPaise: number;
  requiresApproval: boolean;
  policyVersion: number;
}
export interface CancelPreview {
  canCancel: boolean;
  refundPreview: RefundPreview;
}

export interface Address {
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
}
export type AddressInput = Omit<Address, "id" | "isDefault"> & { isDefault?: boolean };
export interface GeocodeResult {
  found: boolean;
  latitude: number | null;
  longitude: number | null;
  approximate: boolean;
}

export interface Ref {
  slug: string;
  nameEn: string;
  nameHi: string;
}
export interface ModeInfo {
  mode: BookingMode;
  durationMinutes: number;
  basePricePaise: number | null;
}
export interface PujaSummary {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  imageUrl: string | null;
  category: Ref | null;
  deity: Ref | null;
  modes: ModeInfo[];
  fromPricePaise: number | null;
}
export interface PujaHit extends PujaSummary {
  matchedAlias: string | null;
}
export interface PujaFaq {
  qEn: string;
  qHi: string;
  aEn: string;
  aHi: string;
}
export interface PujaDetail extends PujaSummary {
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: PujaFaq[];
  related: PujaSummary[];
}
export interface TaxonomySummary {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  pujaCount: number;
}
export interface PujaListPage {
  items: PujaSummary[];
  nextCursor: string | null;
}

export interface ChatMessage {
  id: string;
  bookingId: string;
  senderRole: "customer" | "pandit";
  body: string | null;
  flagged: boolean;
  masked: boolean;
  createdAt: string;
  mine: boolean;
  purged: boolean;
  notice?: { code: "CONTACT_SHARING_NOT_ALLOWED"; message: string };
}
export interface ChatPage {
  items: ChatMessage[];
  nextCursor: string | null;
  open: boolean;
  closesAt: string | null;
}

export interface AppNotification {
  id: string;
  template: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  priority: "urgent" | "normal" | "low";
  readAt: string | null;
  createdAt: string;
}
export interface NotificationPage {
  items: AppNotification[];
  nextCursor: string | null;
  unread: number;
}

/** Socket.IO server events the customer app consumes (frontend/src/lib/realtime/events.ts). */
export interface CustomerEvents extends Record<string, unknown> {
  "booking.status": { bookingId: string; status: BookingStatus; at: string };
  "tracking.location": { bookingId: string; lat: number; lng: number; ts: string };
  "tracking.eta": { bookingId: string; etaMinutes: number; distanceKm: number; source: string };
  "tracking.stale": { bookingId: string };
  "chat.message": ChatMessage;
  "chat.closed": { bookingId: string };
  "notification.new": AppNotification;
}

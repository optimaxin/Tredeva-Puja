/**
 * Temple portal types (docs/TEMPLE_PORTAL_CONTRACT.md; mirrors backend/src/modules/temple-portal/views.ts and
 * frontend/src/lib/temple-portal/types.ts). Amounts are integer paise, ratios integer basis points, days are IST
 * calendar days (`YYYY-MM-DD`), instants are ISO strings.
 */
export type PortalRole = "owner" | "manager" | "viewer";
export const PORTAL_ROLES: readonly PortalRole[] = ["owner", "manager", "viewer"];

export type TempleStatus = "draft" | "onboarding" | "active" | "suspended";
export type LinkedAccountStatus =
  | "not_started"
  | "created"
  | "needs_clarification"
  | "under_review"
  | "activated"
  | "rejected"
  | "suspended";
export type TransferStatus = "pending" | "processed" | "failed" | "reversed";
export type ChadawaStatus = "created" | "paid" | "failed" | "refunded";
export type TempleBookingStatus = "held" | "confirmed" | "cancelled" | "refunded" | "expired";
export const VIEWING_MODES = ["live", "in_person", "recording"] as const;
export type ViewingMode = (typeof VIEWING_MODES)[number];

/** GET /temple/me */
export interface TempleMe {
  user: { id: string; displayName: string | null; portalRole: PortalRole };
  temple: {
    id: string;
    slug: string;
    name: string;
    nameHi: string | null;
    city: string;
    state: string;
    status: TempleStatus;
    bookable: boolean;
    commissionBps: number;
  };
  linkedAccountStatus: LinkedAccountStatus;
}

/** An inclusive IST range, `YYYY-MM-DD`. */
export interface DateRange {
  from: string;
  to: string;
}

export interface ChadawaStats {
  receivedCount: number;
  offeringPaise: number;
  transferredPaise: number;
  pendingTransferPaise: number;
  failedTransferCount: number;
  reversedPaise: number;
  refundedCount: number;
  refundedPaise: number;
  avgOfferingPaise: number;
  uniqueDevotees: number;
}

export interface PujaStats {
  bookingsConfirmed: number;
  grossPaise: number;
  commissionPaise: number;
  netPaise: number;
  seatsSold: number;
  seatsOffered: number;
  fillRateBps: number;
  cancelledCount: number;
  refundedPaise: number;
}

export interface OverviewBlock {
  chadawa: ChadawaStats;
  pujas: PujaStats;
  upcoming: { slots: number; seatsBooked: number };
}

export interface Overview extends OverviewBlock {
  range: DateRange;
  previous?: OverviewBlock & { range?: DateRange };
}

export const TIMESERIES_METRICS = ["chadawa_offering", "chadawa_count", "puja_bookings", "puja_gross"] as const;
export type TimeseriesMetric = (typeof TIMESERIES_METRICS)[number];
export const BUCKETS = ["day", "week", "month"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface TimeseriesPoint {
  bucket: string;
  value: number;
}
export interface Timeseries {
  points: TimeseriesPoint[];
}

export interface OfferingStat {
  offeringId: string;
  name: string;
  nameHi: string | null;
  count: number;
  offeringPaise: number;
  shareBps: number;
  avgPaise: number;
  isActive: boolean;
}
export interface PujaStat {
  templePujaId: string;
  name: string;
  nameHi?: string | null;
  bookings: number;
  grossPaise: number;
  seatsSold: number;
  seatsOffered: number;
  fillRateBps: number;
  isActive: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface PortalChadawaRow {
  id: string;
  reference: string;
  createdAt: string;
  paidAt?: string | null;
  offeringName: string;
  offeringNameHi?: string | null;
  offeringPaise: number;
  devoteeName?: string | null;
  sankalpNames?: string | null;
  status: ChadawaStatus;
  transferStatus: TransferStatus;
  refundedPaise: number;
  receiptNumber?: string | null;
}

export interface PortalBookingRow {
  id: string;
  reference: string;
  createdAt: string;
  pujaName: string;
  pujaNameHi?: string | null;
  slotStartsAt: string;
  viewingMode: ViewingMode;
  devoteeName?: string | null;
  sankalpNames?: string | null;
  pricePaise: number;
  commissionPaise: number;
  netPaise: number;
  status: TempleBookingStatus;
  transferStatus: TransferStatus;
}

export type RequestKind =
  | "offering_create"
  | "offering_change_amount"
  | "puja_create"
  | "puja_change_price"
  | "slot_cancel"
  | "profile_change";
export const REQUEST_KINDS: readonly RequestKind[] = [
  "offering_create",
  "offering_change_amount",
  "puja_create",
  "puja_change_price",
  "slot_cancel",
  "profile_change",
];
export type RequestStatus = "pending" | "approved" | "rejected" | "withdrawn";
export const REQUEST_STATUSES: readonly RequestStatus[] = ["pending", "approved", "rejected", "withdrawn"];

export interface PendingRef {
  id: string;
  kind: RequestKind;
}

export interface PortalOffering {
  id: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  /** null = a custom amount between min and max. */
  amountPaise: number | null;
  minPaise: number;
  maxPaise: number;
  isActive: boolean;
  pendingRequests?: PendingRef[];
}

export interface PortalPuja {
  id: string;
  name: string;
  nameHi: string | null;
  description?: string | null;
  descriptionHi?: string | null;
  pricePaise: number;
  viewingModes: ViewingMode[];
  capacity: number;
  isActive: boolean;
  upcomingSlots: number;
  pendingRequests?: PendingRef[];
}

export type PortalSlotStatus = "open" | "closed" | "cancelled" | "full";
export interface PortalSlot {
  id: string;
  templePujaId?: string;
  pujaName: string;
  pujaNameHi?: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
  booked: number;
  status: PortalSlotStatus;
  hasStream: boolean;
  hasRecording: boolean;
  pendingRequests?: PendingRef[];
}

export interface RosterAttendee {
  reference: string;
  devoteeName: string | null;
  sankalpNames: string | null;
  viewingMode: ViewingMode;
  status: TempleBookingStatus;
}
export interface Roster {
  slot: PortalSlot;
  totalConfirmed?: number;
  attendees: RosterAttendee[];
}

export interface SettlementTotals {
  grossPaise: number;
  commissionPaise: number;
  netPaise: number;
  processedPaise: number;
  pendingPaise: number;
  failedPaise: number;
  reversedPaise?: number;
}
export interface PortalSettlementLine {
  kind: "chadawa" | "temple_puja";
  reference: string;
  at: string;
  status?: string;
  grossPaise: number;
  commissionPaise: number;
  netPaise: number;
  transferStatus: TransferStatus;
  reversedPaise?: number;
}
export interface PortalSettlements {
  range?: DateRange;
  totals: SettlementTotals;
  lines: PortalSettlementLine[];
}

export interface OfferingPatch {
  isActive?: boolean;
  name?: string;
  nameHi?: string | null;
  description?: string | null;
  descriptionHi?: string | null;
}
export interface SlotCreateBody {
  startsAt: string;
  endsAt: string;
  capacity: number;
}
export interface SlotPatch {
  capacity?: number;
  status?: "open" | "closed";
  streamUrl?: string | null;
  recordingUrl?: string | null;
}

/** Strict per-kind payloads: the same validations as the admin endpoints that apply them (backend dto/schemas.ts). */
export interface RequestPayloads {
  offering_create: {
    slug: string;
    name: string;
    nameHi: string | null;
    description: string | null;
    descriptionHi: string | null;
    amountPaise: number | null;
    minPaise?: number;
    maxPaise?: number;
  };
  offering_change_amount: { amountPaise: number | null; minPaise?: number; maxPaise?: number };
  puja_create: {
    pujaTypeId: string;
    pricePaise: number;
    viewingModes: ViewingMode[];
    capacity: number;
    description: string | null;
    descriptionHi: string | null;
  };
  puja_change_price: { pricePaise: number };
  slot_cancel: Record<string, never>;
  profile_change: { description?: string | null; descriptionHi?: string | null };
}

export interface CreateRequestInput {
  kind: RequestKind;
  targetId?: string;
  payload: Record<string, unknown>;
  reason: string;
}

export interface PortalRequest {
  id: string;
  kind: RequestKind;
  targetType?: "offering" | "temple_puja" | "slot" | null;
  targetId?: string | null;
  targetLabel?: string | null;
  payload: Record<string, unknown>;
  reason: string;
  status: RequestStatus;
  decisionNote?: string | null;
  decidedAt?: string | null;
  appliedAt?: string | null;
  createdAt: string;
  requestedByName?: string | null;
}

/** Catalogue puja (public GET /pujas) used by the "new puja" request picker. */
export interface CatalogPuja {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
}

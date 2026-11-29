/**
 * Temple portal types (docs/TEMPLE_PORTAL_CONTRACT.md, "Endpoints"). The contract fixes the
 * endpoints and the main response fields; where it only says "[...]" or "incl." the shape below is an
 * ASSUMPTION to align with the backend (each is marked ASSUMED). All amounts are integer paise,
 * all ratios integer basis points, all dates IST calendar days (`YYYY-MM-DD`) or ISO instants.
 */
import type {
  LinkedAccountStatus,
  TempleStatus,
  TransferStatus,
  ViewingMode,
  ChadawaStatus,
  TempleBookingStatus,
} from "@/lib/temples/types";

export type { LinkedAccountStatus, TempleStatus, TransferStatus, ViewingMode };

export const PORTAL_ROLES = ["owner", "manager", "viewer"] as const;
export type PortalRole = (typeof PORTAL_ROLES)[number];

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
    /** The temple's own settlement term (decision 8). */
    commissionBps: number;
  };
  linkedAccountStatus: LinkedAccountStatus;
}

// ---------------------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------------------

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

/** GET /temple/stats/overview. `previous` is present only with `compare=true`. */
export interface Overview extends OverviewBlock {
  range: DateRange;
  previous?: OverviewBlock & { range?: DateRange };
}

export const TIMESERIES_METRICS = [
  "chadawa_offering",
  "chadawa_count",
  "puja_bookings",
  "puja_gross",
] as const;
export type TimeseriesMetric = (typeof TIMESERIES_METRICS)[number];

export const BUCKETS = ["day", "week", "month"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface TimeseriesPoint {
  /** The bucket's first IST day, `YYYY-MM-DD`. */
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
  /** ASSUMED optional (the contract lists `name` only). */
  nameHi?: string | null;
  bookings: number;
  grossPaise: number;
  seatsSold: number;
  seatsOffered: number;
  fillRateBps: number;
  isActive: boolean;
}

/** ASSUMED: the two breakdowns answer `{ items }` (the contract says "per offering"). */
export interface OfferingStatsResult {
  items: OfferingStat[];
}
export interface PujaStatsResult {
  items: PujaStat[];
}

// ---------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface PortalChadawaRow {
  id: string;
  /** TC-XXXXXX */
  reference: string;
  createdAt: string;
  paidAt?: string | null;
  offeringName: string;
  /** ASSUMED present like the Hindi names elsewhere (the real API sends it). */
  offeringNameHi?: string | null;
  offeringPaise: number;
  devoteeName?: string | null;
  sankalpNames?: string | null;
  status: ChadawaStatus;
  transferStatus: TransferStatus;
  refundedPaise: number;
  receiptNumber?: string | null;
}

/** ASSUMED: the detail is the row shape (the contract only names the route). */
export type PortalChadawaDetail = PortalChadawaRow;

export interface PortalBookingRow {
  id: string;
  /** TB-XXXXXX */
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
export const REQUEST_STATUSES: readonly RequestStatus[] = [
  "pending",
  "approved",
  "rejected",
  "withdrawn",
];

/** ASSUMED: a pending request on a target is a short reference, so the page can link to it. */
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
  /** ASSUMED present (needed to group and to file slot requests); optional for safety. */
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
  attendees: RosterAttendee[];
}

export interface SettlementTotals {
  grossPaise: number;
  commissionPaise: number;
  netPaise: number;
  processedPaise: number;
  pendingPaise: number;
  failedPaise: number;
}

/** ASSUMED line shape (the contract says `lines: [...]`): the temple's view has no convenience fee (decision 4). */
export interface PortalSettlementLine {
  kind: "chadawa" | "temple_puja";
  reference: string;
  at: string;
  grossPaise: number;
  commissionPaise: number;
  netPaise: number;
  transferStatus: TransferStatus;
}

export interface PortalSettlements {
  totals: SettlementTotals;
  lines: PortalSettlementLine[];
}

// ---------------------------------------------------------------------------------------
// Direct decisions and requests
// ---------------------------------------------------------------------------------------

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

/** The per-kind payloads (ASSUMED: they mirror the admin endpoints' fields, strict). */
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
  offering_change_amount: {
    amountPaise: number | null;
    minPaise?: number;
    maxPaise?: number;
  };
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
  /** ASSUMED: a human label of the target (offering or puja name, slot time), when the API provides one. */
  targetLabel?: string | null;
  payload: Record<string, unknown>;
  reason: string;
  status: RequestStatus;
  decisionNote?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  /** ASSUMED: display name of the temple user who filed it. */
  requestedByName?: string | null;
}

// ---------------------------------------------------------------------------------------
// Admin side
// ---------------------------------------------------------------------------------------

export interface AdminPortalUser {
  userId: string;
  displayName: string | null;
  /** Masked like other admin PII views. */
  loginEmail: string | null;
  portalRole: PortalRole;
  status: "active" | "disabled";
  lastSeenAt: string | null;
  mustChangePassword: boolean;
  createdAt: string;
}

export interface IssuePortalUserInput {
  loginEmail: string;
  displayName: string;
  portalRole: PortalRole;
  temporaryPassword?: string;
}

/** POST /admin/temples/:id/portal-users. The password is in this one response only. */
export interface IssuedPortalUser {
  userId: string;
  loginEmail: string;
  temporaryPassword: string;
  loginUrl: string;
}

/** ASSUMED: reset answers the new one-time password (and optionally the login URL). */
export interface ResetPortalUser {
  userId?: string;
  temporaryPassword: string;
  loginUrl?: string;
}

export interface AdminChangeRequest extends PortalRequest {
  templeId: string;
  /** ASSUMED: temple name for the inbox rows. */
  templeName?: string | null;
  decidedByName?: string | null;
  appliedAt?: string | null;
}

import type {
  PortalMemberStatus,
  PortalRole,
  RequestKind,
  RequestStatus,
  RequestTargetType,
} from '../../../db/schema/temple-portal.js';
import type {
  SlotStatus,
  TempleBookingStatus,
  ViewingMode,
} from '../../../db/schema/temple-pujas.js';
import type { ChadawaStatus, TempleStatus, TransferStatus } from '../../../db/schema/temples.js';
import type { Role } from '../../../db/schema/enums.js';
import type { AuditBuilder } from '../../bookings/repositories/bookings.repository.js';
import type { OutboxDraft, TxAudit } from '../../bookings/repositories/records.js';
import type {
  SlotRecord,
  TemplePujaRecord,
} from '../../temple-pujas/repositories/temple-pujas.repository.js';
import type { Bucket } from '../range.js';

export const TEMPLE_PORTAL_REPOSITORY = Symbol('TEMPLE_PORTAL_REPOSITORY');
export type { AuditBuilder, OutboxDraft, TxAudit };

// ------------------------------------------------------------------------------------------------ membership
export interface MemberRecord {
  userId: string;
  templeId: string;
  portalRole: PortalRole;
  status: PortalMemberStatus;
  displayName: string;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  disabledAt: Date | null;
  lastSeenAt: Date | null;
}

/** The membership plus the status of its temple: everything `TempleScopeGuard` needs in ONE read. */
export interface ScopeRecord extends MemberRecord {
  templeStatus: TempleStatus;
}

/** A member with the user facts the admin list shows (the email is still an encrypted envelope here). */
export interface MemberAdminRow extends MemberRecord {
  loginEmailEnc: string | null;
  mustChangePassword: boolean;
}

export interface CreateAccountInput {
  templeId: string;
  firebaseUid: string;
  displayName: string;
  portalRole: PortalRole;
  loginEmailEnc: string;
  loginEmailHash: string;
  passwordBaselineAt: Date | null;
  actorUserId: string;
  audit: TxAudit;
}
export type CreateAccountResult =
  | { ok: true; userId: string; roles: Role[] }
  | { ok: false; reason: 'email_in_use' | 'temple_not_found' | 'already_member' };

export interface MarkPasswordIssuedInput {
  userId: string;
  baselineAt: Date | null;
  actorUserId: string;
  audit: TxAudit;
}

// ------------------------------------------------------------------------------------------------ stats
export interface InstantRange {
  start: Date;
  end: Date;
}

export interface ChadawaStatsRow {
  receivedCount: number;
  offeringPaise: number;
  transferredPaise: number;
  pendingTransferPaise: number;
  failedTransferCount: number;
  reversedPaise: number;
  refundedCount: number;
  refundedPaise: number;
  uniqueDevotees: number;
}

export interface PujaStatsRow {
  bookingsConfirmed: number;
  grossPaise: number;
  commissionPaise: number;
  netPaise: number;
  seatsSold: number;
  seatsOffered: number;
  cancelledCount: number;
  refundedPaise: number;
}

export interface UpcomingStatsRow {
  slots: number;
  seatsBooked: number;
}

export type SeriesMetric = 'chadawa_offering' | 'chadawa_count' | 'puja_bookings' | 'puja_gross';
export interface SeriesRow {
  /** First IST day of the bucket, `YYYY-MM-DD`. Buckets with no data are absent (the service zero-fills). */
  bucket: string;
  value: number;
}

export interface OfferingBreakdownRow {
  offeringId: string;
  name: string;
  nameHi: string | null;
  isActive: boolean;
  count: number;
  offeringPaise: number;
}

export interface PujaBreakdownRow {
  templePujaId: string;
  name: string;
  nameHi: string | null;
  isActive: boolean;
  bookings: number;
  grossPaise: number;
  seatsSold: number;
  seatsOffered: number;
}

// ------------------------------------------------------------------------------------------------ lists
export interface ChadawaFilter {
  status?: Extract<ChadawaStatus, 'paid' | 'refunded'>;
  transferStatus?: TransferStatus;
  offeringId?: string;
  range?: InstantRange;
  /** Reference prefix or part of the devotee name. */
  q?: string;
}

/** What the temple sees of an offering: no user id, no payment ids, no fee. */
export interface PortalChadawaRecord {
  id: string;
  reference: string;
  createdAt: Date;
  capturedAt: Date;
  offeringName: string;
  offeringNameHi: string | null;
  offeringPaise: number;
  devoteeName: string | null;
  sankalpNames: string | null;
  status: ChadawaStatus;
  transferStatus: TransferStatus;
  transferReversedPaise: number;
  receiptNumber: string | null;
}

export interface BookingFilter {
  status?: TempleBookingStatus;
  pujaId?: string;
  slotId?: string;
  range?: InstantRange;
  q?: string;
}

export interface PortalBookingRecord {
  id: string;
  reference: string;
  createdAt: Date;
  capturedAt: Date;
  templePujaId: string;
  pujaName: string;
  pujaNameHi: string | null;
  slotId: string;
  slotStartsAt: Date;
  viewingMode: ViewingMode;
  devoteeName: string | null;
  sankalpNames: string | null;
  pricePaise: number;
  commissionPaise: number;
  netPaise: number;
  status: TempleBookingStatus;
  transferStatus: TransferStatus;
}

export interface PortalSlotRecord {
  id: string;
  templePujaId: string;
  pujaName: string;
  pujaNameHi: string | null;
  /** The puja's own capacity: the ceiling for a slot's capacity. */
  pujaCapacity: number;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  booked: number;
  status: SlotStatus;
  streamUrl: string | null;
  recordingUrl: string | null;
}

export interface SlotQuery {
  range: InstantRange;
  pujaId?: string;
  status?: SlotStatus;
  limit: number;
}

export interface RosterRecord {
  reference: string;
  devoteeName: string | null;
  sankalpNames: string | null;
  viewingMode: ViewingMode;
  status: TempleBookingStatus;
}

export interface PujaWithCounts extends TemplePujaRecord {
  upcomingSlots: number;
}

export interface PendingRef {
  id: string;
  kind: RequestKind;
  targetId: string | null;
}

/** `(at, id)` keyset position, newest first (`at` is the full-precision instant as an ISO string). */
export interface Keyset {
  at: string;
  id: string;
}

// ------------------------------------------------------------------------------------------------ requests
export interface RequestRecord {
  id: string;
  templeId: string;
  requestedBy: string;
  kind: RequestKind;
  targetType: RequestTargetType | null;
  targetId: string | null;
  payload: Record<string, unknown>;
  reason: string;
  status: RequestStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  appliedAt: Date | null;
  createdAt: Date;
}

/** A request with the display names the lists show. */
export interface RequestRow extends RequestRecord {
  templeName: string;
  requestedByName: string | null;
  decidedByName: string | null;
}

export interface NewRequest {
  templeId: string;
  requestedBy: string;
  kind: RequestKind;
  targetType: RequestTargetType | null;
  targetId: string | null;
  payload: Record<string, unknown>;
  reason: string;
}

export type CreateRequestResult =
  { ok: true; request: RequestRecord } | { ok: false; reason: 'limit' | 'duplicate' };

export interface RequestListQuery {
  templeId?: string;
  status?: RequestStatus;
  after?: Keyset;
  /** The admin queue shows the OLDEST pending request first; everything else is newest first. */
  oldestFirst?: boolean;
  limit: number;
}

export interface ApproveInput {
  decidedBy: string;
  note: string | null;
  now: Date;
  /**
   * Applies the request to the world (reusing the admin services). Runs while the request row is locked and still
   * `pending`. If it throws, nothing is decided: the request stays `pending`.
   */
  apply: (request: RequestRecord) => Promise<void>;
  audit: AuditBuilder<RequestRecord>;
  outbox: (request: RequestRecord) => OutboxDraft[];
}

export interface DecideInput {
  decidedBy: string;
  note: string | null;
  now: Date;
  audit: AuditBuilder<RequestRecord>;
  outbox: (request: RequestRecord) => OutboxDraft[];
}

export type DecideResult =
  | { ok: true; request: RequestRow }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'not_pending'; status: RequestStatus };

export interface CancelSlotInput {
  templeId: string;
  actorId: string;
  now: Date;
  audit: AuditBuilder<SlotRecord>;
  outbox: OutboxDraft[];
}
export type CancelSlotResult =
  | { ok: true; slot: SlotRecord; confirmedBookings: number }
  | { ok: false; reason: 'not_found' | 'already_cancelled' | 'past' };

/**
 * Persistence of the temple portal: memberships, the read side of the stats and lists (every query is scoped by a temple id
 * that comes from the caller's membership), the change requests and the slot cancel. Writes to offerings, pujas and slots
 * go through the EXISTING repositories. Tests use `InMemoryTemplePortalRepository`.
 */
export interface TemplePortalRepository {
  // ----------------------------------------------------------- membership
  findScope(userId: string): Promise<ScopeRecord | null>;
  /** Sets `last_seen_at` when it is null or older than `olderThan`. Never throws for a missing row. */
  touchLastSeen(userId: string, now: Date, olderThan: Date): Promise<void>;
  listMembers(templeId: string): Promise<MemberAdminRow[]>;
  findMember(templeId: string, userId: string): Promise<MemberAdminRow | null>;
  /** ONE transaction: users row (must_change_password), roles customer + temple_admin, temple_users row, audit. */
  createAccount(input: CreateAccountInput): Promise<CreateAccountResult>;
  markPasswordIssued(input: MarkPasswordIssuedInput): Promise<boolean>;
  updateMember(
    templeId: string,
    userId: string,
    patch: { portalRole?: PortalRole; displayName?: string },
    actorId: string,
    audit: AuditBuilder<MemberRecord>,
  ): Promise<MemberRecord | null>;
  setMemberStatus(
    templeId: string,
    userId: string,
    status: PortalMemberStatus,
    actorId: string,
    now: Date,
    audit: AuditBuilder<MemberRecord>,
  ): Promise<MemberRecord | null>;

  // ----------------------------------------------------------- stats (all SQL, IST days)
  chadawaStats(templeId: string, range: InstantRange): Promise<ChadawaStatsRow>;
  pujaStats(templeId: string, range: InstantRange): Promise<PujaStatsRow>;
  upcomingStats(templeId: string, now: Date): Promise<UpcomingStatsRow>;
  timeseries(
    templeId: string,
    metric: SeriesMetric,
    bucket: Bucket,
    range: InstantRange,
  ): Promise<SeriesRow[]>;
  offeringBreakdown(templeId: string, range: InstantRange): Promise<OfferingBreakdownRow[]>;
  pujaBreakdown(templeId: string, range: InstantRange): Promise<PujaBreakdownRow[]>;

  // ----------------------------------------------------------- lists
  /** Newest first by `captured_at`, keyset. Only paid / refunded offerings ever appear. */
  listChadawa(
    templeId: string,
    filter: ChadawaFilter,
    after: Keyset | undefined,
    limit: number,
  ): Promise<PortalChadawaRecord[]>;
  countChadawa(templeId: string, filter: ChadawaFilter): Promise<number>;
  findChadawa(templeId: string, id: string): Promise<PortalChadawaRecord | null>;
  /** The id of a paid / refunded offering of this temple that has a receipt (null otherwise). */
  findChadawaReceiptKey(
    templeId: string,
    id: string,
  ): Promise<{ storageKey: string; number: string } | null>;
  /** Newest first by `captured_at`, keyset. Only bookings with a captured payment appear. */
  listBookings(
    templeId: string,
    filter: BookingFilter,
    after: Keyset | undefined,
    limit: number,
  ): Promise<PortalBookingRecord[]>;
  countBookings(templeId: string, filter: BookingFilter): Promise<number>;
  listSlots(templeId: string, query: SlotQuery): Promise<PortalSlotRecord[]>;
  findSlot(templeId: string, slotId: string): Promise<PortalSlotRecord | null>;
  listRoster(templeId: string, slotId: string, limit: number): Promise<RosterRecord[]>;
  countRoster(templeId: string, slotId: string): Promise<number>;
  listPujasWithCounts(templeId: string, now: Date): Promise<PujaWithCounts[]>;
  listPendingRefs(templeId: string): Promise<PendingRef[]>;

  // ----------------------------------------------------------- requests
  createRequest(
    input: NewRequest,
    maxPending: number,
    audit: AuditBuilder<RequestRecord>,
    outbox: (r: RequestRecord) => OutboxDraft[],
  ): Promise<CreateRequestResult>;
  /** `templeId` null = any temple (the admin side). */
  findRequest(templeId: string | null, id: string): Promise<RequestRow | null>;
  listRequests(query: RequestListQuery): Promise<RequestRow[]>;
  /** Guarded `pending -> withdrawn`. */
  withdrawRequest(
    templeId: string,
    id: string,
    input: { byUserId: string; now: Date; audit: AuditBuilder<RequestRecord> },
  ): Promise<DecideResult>;
  rejectRequest(id: string, input: DecideInput): Promise<DecideResult>;
  /** Locks the request, runs `apply`, then marks it approved (+ applied) with its audit row and outbox, in one transaction. */
  approveRequest(id: string, input: ApproveInput): Promise<DecideResult>;
  cancelSlot(slotId: string, input: CancelSlotInput): Promise<CancelSlotResult>;
  listConfirmedBookingIds(slotId: string, limit: number): Promise<string[]>;

  // ----------------------------------------------------------- misc
  writeAudit(actorId: string | null, audit: TxAudit): Promise<void>;
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

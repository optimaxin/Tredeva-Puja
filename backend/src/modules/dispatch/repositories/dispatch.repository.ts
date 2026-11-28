import type {
  CandidateSnapshotRow,
  DispatchOfferStatus,
  DispatchRunSource,
  DispatchRunStatus,
  OfferRejectReason,
} from '../../../db/schema/dispatch.js';
import type { BookingMode } from '../../../db/schema/bookings.js';
import type { BookingRecord, TxAudit, WeeklyWindow } from '../../bookings/repositories/records.js';
import type { RawCandidate } from '../ranking.js';

export const DISPATCH_REPOSITORY = Symbol('DISPATCH_REPOSITORY');

export interface PanditRef {
  /** pandit_profiles.id */
  id: string;
  userId: string;
  status: string;
  fullName: string | null;
}

export interface DispatchRunRecord {
  id: string;
  bookingId: string;
  status: DispatchRunStatus;
  source: DispatchRunSource;
  excludedPanditIds: string[];
  candidateSnapshot: CandidateSnapshotRow[];
  finishReason: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface DispatchOfferRecord {
  id: string;
  runId: string;
  bookingId: string;
  panditId: string;
  rank: number;
  status: DispatchOfferStatus;
  offeredAt: Date;
  expiresAt: Date;
  respondedAt: Date | null;
  rejectReason: OfferRejectReason | null;
  rejectNote: string | null;
}

export interface OtpRecord {
  bookingId: string;
  otpEnc: string;
  otpHash: string;
  attempts: number;
  lockedUntil: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
  regeneratedAt: Date | null;
}

/** What the candidate SQL needs about the booking (all decided by the service: IST date, online gate). */
export interface CandidateQuery {
  bookingId: string;
  pujaSlug: string;
  mode: BookingMode;
  /** Booking language code; must be among the pandit's languages. */
  language: string;
  scheduledFor: Date;
  durationMinutes: number;
  bufferMinutes: number;
  /** null for online bookings (no radius check). */
  point: { latitude: number; longitude: number } | null;
  /** IST calendar day of the slot (blocked dates). */
  istDate: string;
  /** The pandit must be online (the slot starts within ONLINE_REQUIRED_WITHIN_MINUTES). */
  requireOnline: boolean;
  excludePanditIds: string[];
  now: Date;
}

/** A candidate with the weekly windows the pure availability check needs (same rule and `covers` as Phase 5 slots). */
export interface CandidateRow extends RawCandidate {
  weekly: WeeklyWindow[];
}

export interface AuditInput {
  actorId: string;
  entry: TxAudit;
}

export interface NewRun {
  bookingId: string;
  source: DispatchRunSource;
  excludedPanditIds: string[];
  candidateSnapshot: CandidateSnapshotRow[];
  /** `active` (offers follow) or `manual` (nobody to offer to: created already finished). */
  status: Extract<DispatchRunStatus, 'active' | 'manual'>;
  finishReason: string | null;
  now: Date;
}

export interface NewOffer {
  runId: string;
  bookingId: string;
  panditId: string;
  rank: number;
  offeredAt: Date;
  expiresAt: Date;
}

export type ClaimResult =
  | { kind: 'claimed'; offer: DispatchOfferRecord }
  | { kind: 'already'; offer: DispatchOfferRecord }
  | { kind: 'expired'; offer: DispatchOfferRecord }
  | { kind: 'taken'; offer: DispatchOfferRecord }
  | { kind: 'not_found' };

export type OtpAttemptResult =
  | { kind: 'ok' }
  | { kind: 'invalid'; attemptsLeft: number }
  | { kind: 'locked'; retryAfterSeconds: number }
  | { kind: 'missing' };

export type JobScope = 'today' | 'upcoming' | 'past';

export interface JobListQuery {
  panditId: string;
  scope: JobScope;
  now: Date;
  after?: { ts: string; id: string };
  limit: number;
}
export interface JobListRow {
  booking: BookingRecord;
  cursorTs: string;
}

export interface QueueRow {
  booking: BookingRecord;
  latestRun: DispatchRunRecord | null;
  cursorTs: string;
}
export interface QueueQuery {
  now: Date;
  windowHours: number;
  after?: { ts: string; id: string };
  limit: number;
}

export interface DispatchRepository {
  // ---------------------------------------------------------------- pandits
  findPanditByUserId(userId: string): Promise<PanditRef | null>;
  findPanditById(id: string): Promise<PanditRef | null>;

  // ---------------------------------------------------------------- candidates
  /**
   * Eligible pandits (decision 1): approved, specialization = the puja's slug, language, radius (service radius, or the
   * travel radius when they travel outside the city; online bookings skip it), not blocked on the IST date, no
   * overlapping active booking (the busy range of the DB exclusion constraint), `is_online` when `requireOnline`,
   * not excluded. The weekly window check is the caller's (pure, shared with the slot rules).
   */
  findCandidates(query: CandidateQuery): Promise<CandidateRow[]>;

  // ---------------------------------------------------------------- runs
  /**
   * Inserts a run. At most one `active` run exists per booking: when one does, nothing is written and it is returned
   * (`created: false`). `audit` (admin start) is written in the same transaction, only when the run was created.
   */
  createRun(run: NewRun, audit?: AuditInput): Promise<{ run: DispatchRunRecord; created: boolean }>;
  findRun(id: string): Promise<DispatchRunRecord | null>;
  findActiveRun(bookingId: string): Promise<DispatchRunRecord | null>;
  /** Newest first. */
  listRuns(bookingId: string): Promise<DispatchRunRecord[]>;
  /** Compare-and-set: only while the status is one of `from`. Null when it was not. */
  finishRun(
    runId: string,
    from: readonly DispatchRunStatus[],
    to: Exclude<DispatchRunStatus, 'active'>,
    reason: string,
    now: Date,
  ): Promise<DispatchRunRecord | null>;

  // ---------------------------------------------------------------- offers
  /**
   * Inserts an `offered` offer. `null` when the run already has an open offer or this pandit already got one this run
   * (the partial / composite unique indexes), so a retried step never double-offers.
   */
  createOffer(offer: NewOffer): Promise<DispatchOfferRecord | null>;
  findOffer(id: string): Promise<DispatchOfferRecord | null>;
  listOffers(runId: string): Promise<DispatchOfferRecord[]>;
  listOffersForBooking(bookingId: string): Promise<DispatchOfferRecord[]>;
  /** `offered` and not yet expired, soonest expiry first. */
  listLiveOffers(panditId: string, now: Date): Promise<DispatchOfferRecord[]>;
  /**
   * Exclusive accept (decision 16): locks the offer row, then `offered` and not expired becomes `accepted`. A repeat by the
   * same pandit is `already`; an expired / closed one says why. Another pandit's offer is `not_found`.
   */
  claimOffer(offerId: string, panditId: string, now: Date): Promise<ClaimResult>;
  /** Compare-and-set to a final status while the offer is one of `from`. Null when it was not. */
  resolveOffer(
    id: string,
    from: readonly DispatchOfferStatus[],
    to: Exclude<DispatchOfferStatus, 'offered'>,
    now: Date,
    extras?: { rejectReason?: OfferRejectReason; rejectNote?: string | null },
  ): Promise<DispatchOfferRecord | null>;
  /** `offered` offers of the run become `cancelled`; returns them. */
  cancelOpenOffers(runId: string, now: Date): Promise<DispatchOfferRecord[]>;

  // ---------------------------------------------------------------- door OTP
  findOtp(bookingId: string): Promise<OtpRecord | null>;
  /** Insert-if-absent (an OTP is generated once per booking). `created: false` leaves the existing one untouched. */
  insertOtp(
    otp: { bookingId: string; otpEnc: string; otpHash: string },
    now: Date,
  ): Promise<{ otp: OtpRecord; created: boolean }>;
  /** New code, attempts and lock cleared, in one transaction with the audit row. Null when no OTP exists. */
  replaceOtp(
    bookingId: string,
    otp: { otpEnc: string; otpHash: string },
    now: Date,
    audit?: AuditInput,
  ): Promise<OtpRecord | null>;
  /** Removes the OTP (a pandit was un-assigned: the next pandit gets a new one). */
  deleteOtp(bookingId: string): Promise<void>;
  /**
   * One attempt under a row lock (constant-time compare of `expectedHash` with the stored hash): a lock that ran out
   * resets the counter first; the 5th wrong try locks for 15 minutes; a match clears the counter and stamps `verifiedAt`.
   */
  attemptOtp(bookingId: string, expectedHash: string, now: Date): Promise<OtpAttemptResult>;

  // ---------------------------------------------------------------- lists
  listPanditJobs(query: JobListQuery): Promise<JobListRow[]>;
  /** Confirmed unassigned bookings in the window, or whose latest run is `manual`. */
  listQueue(query: QueueQuery): Promise<QueueRow[]>;
}

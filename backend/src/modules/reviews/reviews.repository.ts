import type {
  ReviewCallOutcomeRow,
  ReviewCallStatus,
  ReviewStatus,
} from '../../db/schema/reviews.js';
import type { OutboxDraft } from '../bookings/repositories/records.js';
import type { TxAudit } from '../pandits/repositories/records.js';

export const REVIEWS_REPOSITORY = Symbol('REVIEWS_REPOSITORY');
export type { OutboxDraft, TxAudit };

export interface ReviewRecord {
  id: string;
  bookingId: string;
  customerId: string;
  panditId: string;
  rating: number;
  tags: string[];
  text: string | null;
  status: ReviewStatus;
  hiddenReason: string | null;
  hiddenBy: string | null;
  hiddenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewReview {
  bookingId: string;
  customerId: string;
  panditId: string;
  rating: number;
  tags: string[];
  text: string | null;
}

export interface RatingStatsRecord {
  panditId: string;
  reviewCount: number;
  ratingSum: number;
  /** Index 0 = one star ... index 4 = five stars. */
  stars: [number, number, number, number, number];
}

export interface ReviewsConfigRecord {
  version: number;
  creditPoints: number;
  isPlaceholder: boolean;
  createdAt: Date;
}

export interface ReviewScriptRecord {
  version: number;
  textEn: string;
  textHi: string;
  createdAt: Date;
}

export interface ReviewCallRecord {
  id: string;
  bookingId: string;
  customerId: string;
  panditId: string;
  status: ReviewCallStatus;
  dueBy: Date;
  assignedTo: string | null;
  claimedAt: Date | null;
  attempts: number;
  scriptVersion: number | null;
  outcomes: ReviewCallOutcomeRow[];
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewReviewCall {
  bookingId: string;
  customerId: string;
  panditId: string;
  dueBy: Date;
}

/** What the admin views need next to a row: names come from other tables, the phone is still an AES-GCM envelope here. */
export interface BookingContext {
  bookingCode: string;
  pujaNameEn: string | null;
  pujaNameHi: string | null;
  customerName: string | null;
  customerPhoneEnc: string | null;
  panditName: string | null;
  panditUserId: string | null;
}

export interface AdminReviewQuery {
  rating?: number;
  status?: ReviewStatus;
  panditId?: string;
  after?: { at: string; id: string };
  limit: number;
}

export interface PublicReviewRow {
  review: ReviewRecord;
  customerName: string | null;
}

export interface ReviewCallQuery {
  status?: ReviewCallStatus;
  overdueAt?: Date;
  assignee?: string;
  after?: { dueBy: string; id: string };
  limit: number;
}

/** A completed booking as the reconcile pass sees it. */
export interface CompletedBookingRef {
  bookingId: string;
  customerId: string;
  panditId: string;
  completedAt: Date;
  status: string;
}

export type SetStatusResult =
  | { ok: true; review: ReviewRecord; changed: boolean }
  | { ok: false; reason: 'not_found' };

export type OutcomeResult =
  | { ok: true; call: ReviewCallRecord }
  | { ok: false; reason: 'not_found' | 'not_yours' | 'not_in_progress' };

export interface ReviewsRepository {
  /** Inserts the review and bumps the pandit's stats in one transaction. `exists` when the booking already has one. */
  insertReview(input: NewReview): Promise<{ ok: true; review: ReviewRecord } | { ok: false; reason: 'exists' }>;
  findReviewByBooking(bookingId: string): Promise<ReviewRecord | null>;
  findReviewById(id: string): Promise<ReviewRecord | null>;
  /** Moves a review between published and hidden, adjusting the pandit's stats and writing the audit row, one transaction. */
  setReviewStatus(
    id: string,
    to: ReviewStatus,
    input: { actorId: string; reason: string | null; at: Date; audit: (before: ReviewRecord, after: ReviewRecord) => TxAudit },
  ): Promise<SetStatusResult>;
  getStats(panditId: string): Promise<RatingStatsRecord>;
  listPublishedForPandit(
    panditId: string,
    after: { at: string; id: string } | undefined,
    limit: number,
  ): Promise<PublicReviewRow[]>;
  listForAdmin(q: AdminReviewQuery): Promise<ReviewRecord[]>;

  getConfig(): Promise<ReviewsConfigRecord>;
  saveConfig(
    input: { creditPoints: number; actorId: string; audit: (before: ReviewsConfigRecord, after: ReviewsConfigRecord) => TxAudit },
  ): Promise<ReviewsConfigRecord>;
  getScript(): Promise<ReviewScriptRecord>;
  saveScript(
    input: { textEn: string; textHi: string; actorId: string; audit: (before: ReviewScriptRecord, after: ReviewScriptRecord) => TxAudit },
  ): Promise<ReviewScriptRecord>;

  /** Idempotent per booking: returns the existing row on a repeat. */
  ensureCall(input: NewReviewCall): Promise<{ call: ReviewCallRecord; created: boolean }>;
  findCall(id: string): Promise<ReviewCallRecord | null>;
  listCalls(q: ReviewCallQuery): Promise<ReviewCallRecord[]>;
  /** pending -> in_progress for `actorId`, as one compare-and-set; null when the call is not `pending`. Stamps the script version. */
  claimCall(id: string, actorId: string, scriptVersion: number, at: Date): Promise<ReviewCallRecord | null>;
  /** Releases an in-progress call back to the queue (only its assignee). */
  releaseCall(id: string, actorId: string, at: Date): Promise<ReviewCallRecord | null>;
  /**
   * Records an outcome for the call claimed by `actorId`: guarded on status in_progress and assignee. A reached call ends `done`;
   * an unreached one counts an attempt and returns to `pending` (unassigned), or ends `unreachable` at the third.
   */
  recordOutcome(
    id: string,
    actorId: string,
    outcome: ReviewCallOutcomeRow,
    at: Date,
    maxAttempts: number,
  ): Promise<OutcomeResult>;
  skipCall(id: string, actorId: string, at: Date): Promise<ReviewCallRecord | null>;

  /** Completed bookings (since `since`) that lack a review call; for the reconcile pass. */
  listCompletedWithoutCall(since: Date, limit: number): Promise<CompletedBookingRef[]>;
  /** Completed (not yet reviewed) bookings since `since`; the reconcile re-enqueues their (deduplicated) request rows. */
  listAwaitingReview(since: Date, limit: number): Promise<CompletedBookingRef[]>;
  bookingContext(bookingId: string, customerId: string, panditId: string): Promise<BookingContext>;
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

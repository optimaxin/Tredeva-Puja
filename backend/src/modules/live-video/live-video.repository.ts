import type { BookingStatus } from '../../db/schema/bookings.js';
import type {
  LiveEventKind,
  LiveState,
  NetworkVerdict,
  RecordingState,
} from '../../db/schema/live-video.js';
import type { TxAudit } from '../pandits/repositories/records.js';
import type { OutboxDraft } from '../bookings/repositories/records.js';
import type { LiveTrigger } from './live-session.js';

export const LIVE_VIDEO_REPOSITORY = Symbol('LIVE_VIDEO_REPOSITORY');

export type { OutboxDraft, TxAudit };
export type LiveParty = 'customer' | 'pandit';

export interface LiveSessionRecord {
  bookingId: string;
  room: string;
  state: LiveState;
  openedAt: Date | null;
  startedAt: Date | null;
  endedAt: Date | null;
  customerJoinedAt: Date | null;
  panditJoinedAt: Date | null;
  recordingConsentAt: Date | null;
  recordingConsentBy: string | null;
  panditRecordingConsentAt: Date | null;
  panditRecordingConsentBy: string | null;
  recordingState: RecordingState;
  egressId: string | null;
  recordingKey: string | null;
  recordingDurationSeconds: number | null;
  recordingExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewLiveEvent {
  kind: LiveEventKind;
  actorId?: string | null;
  data?: Record<string, unknown>;
  /** De-duplication key (a webhook id): the same key twice for a booking is stored once. */
  key?: string;
}

export interface LiveEventRecord {
  id: number;
  bookingId: string;
  kind: LiveEventKind;
  actorId: string | null;
  data: Record<string, unknown>;
  createdAt: Date;
}

export interface NetworkCheckInput {
  bookingId: string;
  userId: string;
  downKbps: number;
  upKbps: number;
  rttMs: number;
  verdict: NetworkVerdict;
}

export interface NetworkCheckRecord extends NetworkCheckInput {
  id: string;
  createdAt: Date;
}

export interface AdminLiveQuery {
  state?: LiveState;
  /** Booking `scheduled_for` in `[from, to)`. */
  from?: Date;
  to?: Date;
  after?: { at: string; id: string };
  limit: number;
}

export interface AdminLiveRow {
  session: LiveSessionRecord;
  bookingCode: string;
  bookingStatus: BookingStatus;
  scheduledFor: Date;
  durationMinutes: number;
}

export interface RecordingResult {
  ready: boolean;
  durationSeconds: number | null;
  expiresAt: Date | null;
}

export interface DeleteRecordingInput {
  /** Null for the retention job. */
  actorId: string | null;
  kind: 'recording_deleted' | 'recording_expired';
  reason: string;
  /** Builds the admin audit row from the rows read INSIDE the transaction. */
  audit: (before: LiveSessionRecord, after: LiveSessionRecord) => TxAudit;
}

/**
 * Persistence for live sessions. Every state change is ONE guarded statement (`UPDATE ... WHERE state IN (...)`), so a replayed
 * webhook or job, or two racing requests, can never move a session backwards or twice. `null`/`false` results mean "the guard
 * did not match" and callers treat that as "already past it".
 */
export interface LiveVideoRepository {
  /** Creates the row when absent (the booking must be online: the DB refuses otherwise) and returns it. */
  ensureSession(bookingId: string, room: string): Promise<LiveSessionRecord>;
  findSession(bookingId: string): Promise<LiveSessionRecord | null>;
  /** Applies a guarded state transition; null when the session is missing or the trigger is not valid from its state. */
  transition(
    bookingId: string,
    trigger: Exclude<LiveTrigger, 'both_joined'>,
    at: Date,
  ): Promise<LiveSessionRecord | null>;
  /**
   * A participant connected: stamps their first join, opens the session when it was not open, and moves it to `live` when BOTH
   * have joined. `becameLive` is true only for the call that made that transition.
   */
  recordJoin(
    bookingId: string,
    party: LiveParty,
    at: Date,
  ): Promise<{ session: LiveSessionRecord | null; becameLive: boolean }>;
  /** Sets (`userId`) or clears (`null`) one party's consent; `started` when the session is already live or over. */
  setConsent(
    bookingId: string,
    party: LiveParty,
    userId: string | null,
    at: Date,
  ): Promise<'ok' | 'started' | 'missing'>;
  /** `none -> starting` with the key, only while live and both consented. Null when the guard did not match. */
  beginRecording(bookingId: string, key: string): Promise<LiveSessionRecord | null>;
  attachEgress(bookingId: string, egressId: string): Promise<boolean>;
  /** `starting -> recording` (the egress_started webhook); records the egress id when not yet known. */
  markRecordingStarted(bookingId: string, egressId: string): Promise<boolean>;
  /** The egress ended: `ready` (with duration and expiry) or `failed`. Only from starting/recording/processing, only our egress. */
  endRecording(
    bookingId: string,
    egressId: string,
    result: RecordingResult,
  ): Promise<LiveSessionRecord | null>;
  failRecording(bookingId: string): Promise<boolean>;
  /** `-> deleted` with the audit row and the event in the same transaction. Null when there was nothing to delete. */
  markRecordingDeleted(
    bookingId: string,
    input: DeleteRecordingInput,
  ): Promise<{ before: LiveSessionRecord; after: LiveSessionRecord } | null>;
  listExpiredRecordings(now: Date, limit: number): Promise<LiveSessionRecord[]>;

  /** False when the dedupe key already exists for this booking. */
  appendEvent(bookingId: string, event: NewLiveEvent): Promise<boolean>;
  listEvents(bookingId: string, limit: number): Promise<LiveEventRecord[]>;

  /** False when the booking already has the maximum number of checks. */
  addNetworkCheck(input: NetworkCheckInput): Promise<boolean>;
  listNetworkChecks(bookingId: string, limit: number): Promise<NetworkCheckRecord[]>;

  listForAdmin(q: AdminLiveQuery): Promise<AdminLiveRow[]>;
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

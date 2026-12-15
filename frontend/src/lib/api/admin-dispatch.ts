/**
 * Admin dispatch and trust API (Phase 6). `dispatch.manage`: queue, booking dispatch detail, force
 * start, un-assign, door-OTP reset. `trust.review`: contact-sharing flags. The queue/detail/flag
 * response shapes are not in docs/PHASE6_CONTRACT.md "Types"; they follow the 6a/6b backend
 * (`dispatch/admin-dispatch.service.ts`, `trust/dto/schemas.ts`).
 */
import type { BookingStatus } from "./bookings";
import type { OfferStatus, RejectReason } from "./pandit-jobs";
import { createSender, enc, query, type ApiOptions } from "./send";

export type RunStatus = "active" | "assigned" | "manual" | "cancelled" | "exhausted";
export type RunSource = "confirmed" | "scheduled" | "admin" | "unassign";

/** Where a queued booking stands: offering = an active run, manual = needs an admin, waiting = not started. */
export type QueueState = "manual" | "offering" | "waiting";

export interface DispatchBooking {
  id: string;
  code: string;
  status: BookingStatus;
  mode: "offline" | "online";
  scheduledFor: string;
  city: string;
  pincode: string | null;
  language: string;
  panditId: string | null;
}

export interface RunView {
  id: string;
  status: RunStatus;
  source: RunSource;
  startedAt: string;
  finishedAt: string | null;
  finishReason: string | null;
  offerCount: number;
}

export interface QueueItem {
  booking: DispatchBooking;
  state: QueueState;
  run: RunView | null;
}

export interface QueuePage {
  items: QueueItem[];
  nextCursor: string | null;
}

export interface OfferTimelineRow {
  id: string;
  panditId: string;
  panditName: string | null;
  rank: number;
  status: OfferStatus;
  offeredAt: string;
  expiresAt: string;
  respondedAt: string | null;
  rejectReason: RejectReason | string | null;
}

export interface RunDetail extends RunView {
  excludedPanditIds: string[];
  offers: OfferTimelineRow[];
}

export interface Candidate {
  panditId: string;
  panditName: string | null;
  score: number;
  distanceKm: number | null;
  jobsLast7d: number;
  rating: number;
}

export interface DispatchDetail {
  booking: DispatchBooking;
  activeRun: RunDetail | null;
  runs: RunDetail[];
  candidates: Candidate[];
}

export type TrustFlagStatus = "open" | "reviewed" | "dismissed";
export type TrustSeverity = "normal" | "high";
export const TRUST_STATUSES = ["open", "reviewed", "dismissed"] as const;

/** Phase 9c widened the kinds (`docs/PHASE9_CONTRACT.md` 9c decision 1). */
export type TrustFlagKind =
  "contact_sharing" | "review_call" | "anomaly" | "mystery_shop";
export const TRUST_FLAG_KINDS: readonly TrustFlagKind[] = [
  "contact_sharing",
  "review_call",
  "anomaly",
  "mystery_shop",
];

export interface TrustFlag {
  id: string;
  /** Null for flags about a pandit (anomalies, mystery shops). */
  bookingId: string | null;
  bookingCode: string | null;
  /** The pandit profile the flag is about, when it is about one. */
  subjectPanditId?: string | null;
  userId: string;
  messageId: string | null;
  kind: TrustFlagKind;
  severity: TrustSeverity;
  /** Matched categories only (never raw text). */
  evidence: Record<string, unknown>;
  status: TrustFlagStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export interface TrustFlagPage {
  items: TrustFlag[];
  nextCursor: string | null;
}

export interface TrustFlagDetail extends TrustFlag {
  message: {
    id: string;
    senderRole: "customer" | "pandit";
    /** The decrypted original; null once purged. Reading it is audited. */
    body: string | null;
    createdAt: string;
    purged: boolean;
  } | null;
}

export interface ResolveFlagInput {
  status: "reviewed" | "dismissed";
  note?: string;
}

export function createAdminDispatchApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    dispatch: {
      queue: (params: { cursor?: string | null; limit?: number } = {}) =>
        send<QueuePage>(
          "GET",
          `/admin/dispatch/queue${query({ cursor: params.cursor, limit: params.limit })}`,
        ),
      get: (bookingId: string) =>
        send<DispatchDetail>("GET", `/admin/dispatch/bookings/${enc(bookingId)}`),
      /** Force-start a run (409 DISPATCH_NOT_AVAILABLE when the booking cannot be dispatched). */
      start: (bookingId: string) =>
        send<DispatchDetail>("POST", `/admin/dispatch/bookings/${enc(bookingId)}/start`, {
          json: {},
        }),
      /** Takes the pandit off a `pandit_assigned` booking; a new run starts without them. */
      unassign: (bookingId: string, reason: string) =>
        send<DispatchDetail>(
          "POST",
          `/admin/dispatch/bookings/${enc(bookingId)}/unassign`,
          { json: { reason } },
        ),
      /** New door OTP, attempts and lock cleared. 204; only while the OTP is live. */
      resetOtp: (bookingId: string, reason?: string) =>
        send<void>("POST", `/admin/bookings/${enc(bookingId)}/otp/reset`, {
          json: reason?.trim() ? { reason: reason.trim() } : {},
        }),
    },
    trust: {
      list: (
        params: {
          status?: TrustFlagStatus;
          kind?: TrustFlagKind;
          cursor?: string | null;
        } = {},
      ) =>
        send<TrustFlagPage>(
          "GET",
          `/admin/trust/flags${query({ status: params.status, kind: params.kind, cursor: params.cursor })}`,
        ),
      get: (id: string) => send<TrustFlagDetail>("GET", `/admin/trust/flags/${enc(id)}`),
      resolve: (id: string, input: ResolveFlagInput) =>
        send<TrustFlag>("POST", `/admin/trust/flags/${enc(id)}/resolve`, {
          json: input.note?.trim()
            ? { status: input.status, note: input.note.trim() }
            : { status: input.status },
        }),
    },
  };
}

export type AdminDispatchApi = ReturnType<typeof createAdminDispatchApi>;

export const adminDispatchApi: AdminDispatchApi = createAdminDispatchApi();

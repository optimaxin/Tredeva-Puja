/**
 * Pandit jobs API (Phase 6, docs/PHASE6_CONTRACT.md "Endpoints > Pandit" and "Types"). Owner-scoped:
 * a pandit only ever sees their own offers and jobs, and never the customer's phone number
 * (contact goes through in-app chat and calls, see conversation.ts).
 *
 * The lifecycle calls are idempotent by state on the server: repeating one after it succeeded
 * returns the current job, so a retrying client never needs special handling.
 */
import { IdentityApiError } from "./identity";
import type { BookingStatus } from "./bookings";
import { createSender, enc, query, type ApiOptions } from "./send";

export type OfferStatus =
  "offered" | "accepted" | "rejected" | "expired" | "cancelled" | "failed";

export interface PujaCard {
  slug: string;
  nameEn: string;
  nameHi: string;
}

export interface Offer {
  id: string;
  bookingId: string;
  status: OfferStatus;
  /** The 60 s accept timer ends here (server clock). */
  expiresAt: string;
  puja: PujaCard;
  mode: "offline" | "online";
  scheduledFor: string;
  durationMinutes: number;
  area: { city: string; pincode: string | null };
  distanceKm: number | null;
}

export const REJECT_REASONS = ["busy", "too_far", "personal", "other"] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];
export const REJECT_NOTE_MAX = 200;

export interface RejectInput {
  reason: RejectReason;
  /** Optional, at most 200 characters. */
  note?: string;
}

export interface JobSummary {
  bookingId: string;
  code: string;
  status: BookingStatus;
  puja: PujaCard;
  mode: "offline" | "online";
  scheduledFor: string;
  durationMinutes: number;
  city: string;
  customerFirstName: string;
}

export interface JobAddress {
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
}

export interface JobDetail extends JobSummary {
  address: JobAddress | null;
  sankalpName: string | null;
  gotra: string | null;
  language: string;
  notes: string | null;
  canDepart: boolean;
  canArrive: boolean;
  canStart: boolean;
  canComplete: boolean;
  chatOpen: boolean;
  callAvailable: boolean;
  /** Present while the door OTP can be entered; null otherwise. */
  otp: { locked: boolean; attemptsLeft: number } | null;
}

export type JobScope = "today" | "upcoming" | "past";

export interface JobPage {
  items: JobSummary[];
  nextCursor: string | null;
}

export interface JobListQuery {
  scope: JobScope;
  cursor?: string | null;
  limit?: number;
}

/** `details.attemptsLeft` of a 409 OTP_INVALID, or null. */
export function attemptsLeftFromError(error: unknown): number | null {
  if (!(error instanceof IdentityApiError) || error.code !== "OTP_INVALID") return null;
  const value = (error.details as { attemptsLeft?: unknown } | undefined)?.attemptsLeft;
  return typeof value === "number" ? value : null;
}

/** `details.retryAfterSeconds` of a 423 OTP_LOCKED (or a 429 OTP_RATE_LIMITED), or null. */
export function retryAfterFromError(error: unknown): number | null {
  if (
    !(error instanceof IdentityApiError) ||
    (error.code !== "OTP_LOCKED" && error.code !== "OTP_RATE_LIMITED")
  )
    return null;
  const value = (error.details as { retryAfterSeconds?: unknown } | undefined)
    ?.retryAfterSeconds;
  return typeof value === "number" ? value : null;
}

export function createPanditJobsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const job = (id: string, action: string) => `/pandit/jobs/${enc(id)}/${action}`;
  return {
    offers: async () =>
      (await send<{ items: Offer[] }>("GET", "/pandit/jobs/offers")).items,
    accept: (offerId: string) =>
      send<JobDetail>("POST", `/pandit/jobs/offers/${enc(offerId)}/accept`, { json: {} }),
    reject: (offerId: string, input: RejectInput) =>
      send<void>("POST", `/pandit/jobs/offers/${enc(offerId)}/reject`, {
        json: input.note?.trim()
          ? { reason: input.reason, note: input.note.trim() }
          : { reason: input.reason },
      }),
    list: (params: JobListQuery) =>
      send<JobPage>(
        "GET",
        `/pandit/jobs${query({
          scope: params.scope,
          cursor: params.cursor,
          limit: params.limit,
        })}`,
      ),
    get: (bookingId: string) => send<JobDetail>("GET", `/pandit/jobs/${enc(bookingId)}`),
    depart: (bookingId: string) =>
      send<JobDetail>("POST", job(bookingId, "depart"), { json: {} }),
    arrive: (bookingId: string) =>
      send<JobDetail>("POST", job(bookingId, "arrive"), { json: {} }),
    start: (bookingId: string, otp: string) =>
      send<JobDetail>("POST", job(bookingId, "start"), { json: { otp } }),
    complete: (bookingId: string) =>
      send<JobDetail>("POST", job(bookingId, "complete"), { json: {} }),
  };
}

export type PanditJobsApi = ReturnType<typeof createPanditJobsApi>;

export const panditJobsApi: PanditJobsApi = createPanditJobsApi();

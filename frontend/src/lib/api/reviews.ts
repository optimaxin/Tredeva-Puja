/**
 * Reviews and review calls (Phase 9a, docs/PHASE9_CONTRACT.md "9a"). Shapes follow
 * backend/src/modules/reviews (`reviews.controllers.ts`, `dto/schemas.ts`, `review-views.ts`).
 * Customer routes need sign-in; `/admin/review*` needs `reviews.manage`.
 */
import { createSender, enc, query, type ApiOptions } from "./send";

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const REVIEW_TAG_KEYS = [
  "punctual",
  "knowledgeable",
  "respectful",
  "clean_rituals",
  "clear_explanation",
  "good_communication",
  "late",
  "unprofessional",
  "asked_extra_money",
  "shared_contact",
] as const;
export type ReviewTagKey = (typeof REVIEW_TAG_KEYS)[number];
/** The first six are praise, the last four are concerns. */
export const POSITIVE_TAGS: readonly ReviewTagKey[] = REVIEW_TAG_KEYS.slice(0, 6);
export const NEGATIVE_TAGS: readonly ReviewTagKey[] = REVIEW_TAG_KEYS.slice(6);

export interface ReviewTag {
  key: string;
  labelEn: string;
  labelHi: string;
}

export type ReviewStatus = "published" | "hidden";
export const REVIEW_STATUSES: readonly ReviewStatus[] = ["published", "hidden"];

export interface ReviewView {
  id: string;
  bookingId: string;
  rating: number;
  tags: string[];
  text: string | null;
  status: ReviewStatus;
  createdAt: string;
}

export interface AdminReview extends ReviewView {
  panditId: string;
  hiddenReason: string | null;
  hiddenAt: string | null;
}

export interface CreateReviewInput {
  rating: number;
  tags: string[];
  text?: string;
}

/** The booking review window (backend `REVIEW_WINDOW_MS`): 14 days from `completed_at`. */
export const REVIEW_WINDOW_DAYS = 14;

export function createReviewsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    tags: async () => (await send<{ items: ReviewTag[] }>("GET", "/reviews/tags")).items,
    /** 409 REVIEW_NOT_ALLOWED | REVIEW_WINDOW_CLOSED | REVIEW_EXISTS. */
    create: (bookingId: string, input: CreateReviewInput) =>
      send<ReviewView>("POST", `/bookings/${enc(bookingId)}/review`, { json: input }),
    /** 404 REVIEW_NOT_FOUND (none yet) or BOOKING_NOT_FOUND (not yours). */
    get: (bookingId: string) =>
      send<ReviewView>("GET", `/bookings/${enc(bookingId)}/review`),
  };
}
export type ReviewsApi = ReturnType<typeof createReviewsApi>;
export const reviewsApi: ReviewsApi = createReviewsApi();

// ------------------------------------------------------------------------------ admin
export interface ReviewsConfig {
  version: number;
  creditPoints: number;
  isPlaceholder: boolean;
  createdAt: string;
}
export interface ReviewScript {
  version: number;
  textEn: string;
  textHi: string;
  createdAt: string;
}

export type ReviewCallStatus =
  "pending" | "in_progress" | "done" | "unreachable" | "skipped";
export const REVIEW_CALL_STATUSES: readonly ReviewCallStatus[] = [
  "pending",
  "in_progress",
  "done",
  "unreachable",
  "skipped",
];

export interface ReviewCallOutcomeRow {
  at: string;
  by: string;
  reached: boolean;
  satisfaction: number | null;
  onTime: boolean | null;
  contactSharedOffPlatform: boolean | null;
  askedExtraMoney: boolean | null;
  qualityConcerns: string | null;
  notes: string | null;
  scriptVersion: number | null;
}

export interface ReviewCall {
  id: string;
  bookingId: string;
  bookingCode: string;
  status: ReviewCallStatus;
  dueBy: string;
  overdue: boolean;
  assignedTo: string | null;
  attempts: number;
  scriptVersion: number | null;
  puja: { nameEn: string | null; nameHi: string | null };
  pandit: { name: string | null };
  /** Only for the assigned caller of an in-progress call. */
  customer: { firstName: string | null; maskedPhone: string | null } | null;
  outcomes: ReviewCallOutcomeRow[];
  completedAt: string | null;
  createdAt: string;
}

export interface ClaimedCall {
  call: ReviewCall;
  script: { version: number; textEn: string; textHi: string };
}

export interface CallOutcomeInput {
  reached: boolean;
  satisfaction?: number;
  onTime?: boolean;
  contactSharedOffPlatform?: boolean;
  askedExtraMoney?: boolean;
  qualityConcerns?: string;
  notes?: string;
}

export function createAdminReviewsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const call = (id: string) => `/admin/review-calls/${enc(id)}`;
  return {
    list: (
      params: {
        rating?: number;
        status?: ReviewStatus;
        panditId?: string;
        cursor?: string | null;
      } = {},
    ) => send<Page<AdminReview>>("GET", `/admin/reviews${query({ ...params })}`),
    hide: (id: string, reason: string) =>
      send<AdminReview>("POST", `/admin/reviews/${enc(id)}/hide`, { json: { reason } }),
    restore: (id: string) =>
      send<AdminReview>("POST", `/admin/reviews/${enc(id)}/restore`, { json: {} }),
    config: () => send<ReviewsConfig>("GET", "/admin/reviews/config"),
    saveConfig: (creditPoints: number) =>
      send<ReviewsConfig>("PUT", "/admin/reviews/config", { json: { creditPoints } }),
    script: () => send<ReviewScript>("GET", "/admin/review-script"),
    saveScript: (input: { textEn: string; textHi: string }) =>
      send<ReviewScript>("PUT", "/admin/review-script", { json: input }),
    calls: (
      params: {
        status?: ReviewCallStatus;
        overdue?: boolean;
        assignee?: string;
        cursor?: string | null;
      } = {},
    ) =>
      send<Page<ReviewCall>>(
        "GET",
        `/admin/review-calls${query({
          status: params.status,
          overdue: params.overdue ? "true" : undefined,
          assignee: params.assignee,
          cursor: params.cursor,
        })}`,
      ),
    getCall: (id: string) => send<ReviewCall>("GET", call(id)),
    /** 409 REVIEW_CALL_NOT_PENDING when someone else took it. */
    claim: (id: string) => send<ClaimedCall>("POST", `${call(id)}/claim`, { json: {} }),
    release: (id: string) =>
      send<ReviewCall>("POST", `${call(id)}/release`, { json: {} }),
    skip: (id: string) => send<ReviewCall>("POST", `${call(id)}/skip`, { json: {} }),
    outcome: (id: string, input: CallOutcomeInput) =>
      send<ReviewCall>("POST", `${call(id)}/outcome`, { json: input }),
  };
}
export type AdminReviewsApi = ReturnType<typeof createAdminReviewsApi>;
export const adminReviewsApi: AdminReviewsApi = createAdminReviewsApi();

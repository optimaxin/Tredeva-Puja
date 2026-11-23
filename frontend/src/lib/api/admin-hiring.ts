/**
 * Admin hiring API (docs/PHASE3_CONTRACT.md, "Phase 3 addendum 2": admin endpoints).
 */
import type { DocumentReview, DocumentSummary } from "./pandit";
import type { HiringApplication, HiringStatus } from "./hiring";
import { createSender, enc, query, type ApiOptions } from "./send";

export type HiringAction =
  "request_changes" | "schedule_interview" | "pass" | "reject" | "reopen";

export interface HiringRow {
  id: string;
  referenceCode: string;
  fullName: string | null;
  status: HiringStatus;
  city: string | null;
  state: string | null;
  specializations: string[];
  languages: string[];
  submittedAt: string | null;
  createdAt: string;
  documentsAccepted: number;
  documentsTotal: number;
}

export interface HiringEvent {
  id: string;
  fromStatus: HiringStatus | null;
  toStatus: HiringStatus;
  action: string;
  note: string | null;
  /** null = the applicant. */
  actorUserId: string | null;
  createdAt: string;
}

export interface HiringInterview {
  id: string;
  scheduledAt: string;
  meetUrl: string;
  outcome: "scheduled" | "passed" | "failed" | "no_show";
  note: string | null;
  createdAt: string;
}

export interface AdminHiringDetail extends Omit<HiringApplication, "phone" | "email"> {
  /** Masked. */
  phone: string | null;
  /** Masked. */
  email: string | null;
  events: HiringEvent[];
  interviews: HiringInterview[];
  aadhaarDuplicate: boolean;
}

export interface HiringTransitionInput {
  action: HiringAction;
  note?: string;
  /** ISO-8601, schedule_interview only. */
  scheduledAt?: string;
  /** https URL, schedule_interview only. */
  meetUrl?: string;
}

export interface CreateAccountInput {
  loginEmail: string;
  /** Omit to let the server generate one. */
  temporaryPassword?: string;
}

export interface CreatedAccount {
  userId: string;
  panditId: string;
  loginEmail: string;
  /** Shown once: never stored or logged server side. */
  temporaryPassword: string;
  loginUrl: string;
}

export interface HiringListQuery {
  status?: HiringStatus;
  q?: string;
  cursor?: string | null;
  limit?: number;
}

export function createAdminHiringApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: (params: HiringListQuery = {}) =>
      send<{ items: HiringRow[]; nextCursor: string | null }>(
        "GET",
        `/admin/hiring${query({
          status: params.status,
          q: params.q?.trim(),
          cursor: params.cursor,
          limit: params.limit,
        })}`,
      ),
    counts: async () =>
      (
        await send<{ counts: Record<HiringStatus, number> }>(
          "GET",
          "/admin/hiring/counts",
        )
      ).counts,
    get: (id: string) => send<AdminHiringDetail>("GET", `/admin/hiring/${enc(id)}`),
    /** Mints a signed URL (5 min). Audited: call it only on an explicit click. */
    documentUrl: (id: string, documentId: string) =>
      send<{ url: string; expiresAt: string }>(
        "GET",
        `/admin/hiring/${enc(id)}/documents/${enc(documentId)}/url`,
      ),
    reviewDocument: (
      id: string,
      documentId: string,
      input: { review: Exclude<DocumentReview, "uploaded">; note?: string },
    ) =>
      send<DocumentSummary>(
        "PATCH",
        `/admin/hiring/${enc(id)}/documents/${enc(documentId)}`,
        { json: input },
      ),
    transition: (id: string, input: HiringTransitionInput) =>
      send<AdminHiringDetail>("POST", `/admin/hiring/${enc(id)}/transitions`, {
        json: input,
      }),
    /** Hands out credentials: the response carries the temporary password, once. */
    createAccount: (id: string, input: CreateAccountInput) =>
      send<CreatedAccount>("POST", `/admin/hiring/${enc(id)}/create-account`, {
        json: input,
      }),
    resetPassword: async (id: string, temporaryPassword?: string) =>
      (
        await send<{ temporaryPassword: string }>(
          "POST",
          `/admin/hiring/${enc(id)}/reset-password`,
          { json: temporaryPassword ? { temporaryPassword } : {} },
        )
      ).temporaryPassword,
  };
}

export type AdminHiringApi = ReturnType<typeof createAdminHiringApi>;

export const adminHiringApi: AdminHiringApi = createAdminHiringApi();

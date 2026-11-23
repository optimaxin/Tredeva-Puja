/**
 * Admin pandit onboarding API (Phase 3), mirrors docs/PHASE3_CONTRACT.md "Admin endpoints".
 */
import type { PanditAction } from "@/lib/pandit/transitions";
import type { PanditStatus } from "@/lib/pandit-constants";
import type {
  BankSummary,
  DocumentReview,
  DocumentSummary,
  PanditApplication,
  PolicyView,
  TrainingModuleView,
} from "./pandit";
import { createSender, enc, query, type ApiOptions } from "./send";

export interface AdminPanditRow {
  id: string;
  userId: string;
  fullName: string | null;
  status: PanditStatus;
  serviceAddressText: string | null;
  specializations: string[];
  languages: string[];
  submittedAt: string | null;
  createdAt: string;
  documentsAccepted: number;
  documentsTotal: number;
}

export interface StatusEvent {
  id: string;
  fromStatus: PanditStatus | null;
  toStatus: PanditStatus;
  action: string;
  note: string | null;
  /** null = the pandit themselves. */
  actorUserId: string | null;
  createdAt: string;
}

export interface Interview {
  id: string;
  scheduledAt: string;
  meetUrl: string;
  outcome: "scheduled" | "passed" | "failed" | "no_show";
  note: string | null;
  createdAt: string;
}

export interface AdminPanditDetail extends Omit<PanditApplication, "bank"> {
  user: {
    id: string;
    displayName: string | null;
    /** Masked. */
    email: string | null;
    /** Masked. */
    phone: string | null;
  };
  aadhaarDuplicateOf: string | null;
  events: StatusEvent[];
  interviews: Interview[];
  training: { modules: TrainingModuleView[] };
  policies: { items: PolicyView[] };
  bank: (BankSummary & { accountNumberLast4?: string }) | null;
}

export interface TransitionInput {
  action: PanditAction;
  note?: string;
  /** ISO-8601, schedule_interview only. */
  scheduledAt?: string;
  /** https URL, schedule_interview only. */
  meetUrl?: string;
}

export interface PanditListQuery {
  status?: PanditStatus;
  q?: string;
  cursor?: string | null;
  limit?: number;
}

export function createAdminPanditsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: (params: PanditListQuery = {}) =>
      send<{ items: AdminPanditRow[]; nextCursor: string | null }>(
        "GET",
        `/admin/pandits${query({
          status: params.status,
          q: params.q?.trim(),
          cursor: params.cursor,
          limit: params.limit,
        })}`,
      ),
    counts: async () =>
      (
        await send<{ counts: Record<PanditStatus, number> }>(
          "GET",
          "/admin/pandits/counts",
        )
      ).counts,
    get: (id: string) => send<AdminPanditDetail>("GET", `/admin/pandits/${enc(id)}`),
    /** Mints a signed URL (5 min). Every call is audited: call it only on an explicit click. */
    documentUrl: (id: string, documentId: string) =>
      send<{ url: string; expiresAt: string }>(
        "GET",
        `/admin/pandits/${enc(id)}/documents/${enc(documentId)}/url`,
      ),
    reviewDocument: (
      id: string,
      documentId: string,
      input: { review: Exclude<DocumentReview, "uploaded">; note?: string },
    ) =>
      send<DocumentSummary>(
        "PATCH",
        `/admin/pandits/${enc(id)}/documents/${enc(documentId)}`,
        { json: input },
      ),
    setBankStatus: (
      id: string,
      input: { status: "verified" | "failed"; note?: string },
    ) =>
      send<BankSummary>("PUT", `/admin/pandits/${enc(id)}/bank/status`, { json: input }),
    transition: (id: string, input: TransitionInput) =>
      send<AdminPanditDetail>("POST", `/admin/pandits/${enc(id)}/transitions`, {
        json: input,
      }),
  };
}

export type AdminPanditsApi = ReturnType<typeof createAdminPanditsApi>;

export const adminPanditsApi: AdminPanditsApi = createAdminPanditsApi();

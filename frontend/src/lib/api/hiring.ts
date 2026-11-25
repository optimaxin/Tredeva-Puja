/**
 * Public hiring API (docs/PHASE3_CONTRACT.md, "Phase 3 addendum 2"). No login: every call after
 * the draft is created carries the applicant's access token in `X-Hiring-Token`, and never a
 * Firebase `Authorization` header (so a signed-in visitor's session is not sent along).
 */
import type { DocumentKind } from "@/lib/pandit-constants";
import type { DocumentSummary, EducationEntry, Gender, WeeklyWindow } from "./pandit";
import { createSender, enc, query, type ApiOptions } from "./send";

export const HIRING_STATUSES = [
  "draft",
  "submitted",
  "changes_requested",
  "interview_scheduled",
  "passed",
  "rejected",
  "account_created",
] as const;
export type HiringStatus = (typeof HIRING_STATUSES)[number];

export interface HiringApplication {
  id: string;
  /** e.g. "TP-7KQ2M9" */
  referenceCode: string;
  status: HiringStatus;
  fullName: string | null;
  /** E.164, required to submit. */
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  dateOfBirth: string | null;
  gender: Gender | null;
  bio: string | null;
  education: EducationEntry[];
  experienceYears: number | null;
  specializations: string[];
  languages: string[];
  /** Answers from the Travel step (null = not answered yet). Base location is city + state. */
  travelOutsideCity: boolean | null;
  travelOutsideIndia: boolean | null;
  /** 1..3000 km; only set while `travelOutsideCity` is true. */
  travelRadiusKm: number | null;
  weeklyAvailability: WeeklyWindow[];
  panLast4: string | null;
  aadhaarProvided: boolean;
  consentAcceptedAt: string | null;
  documents: DocumentSummary[];
  reviewNote: string | null;
  interview: { scheduledAt: string; meetUrl: string } | null;
  checklist: { complete: boolean; missing: string[] };
  submittedAt: string | null;
  createdAt: string;
}

/** PATCH /hiring/applications/me. Everything optional; numbers are write-only. */
export interface UpdateHiringInput {
  fullName?: string;
  phone?: string;
  email?: string;
  city?: string;
  state?: string;
  dateOfBirth?: string;
  gender?: Gender;
  bio?: string | null;
  education?: EducationEntry[];
  experienceYears?: number;
  specializations?: string[];
  languages?: string[];
  travelOutsideCity?: boolean;
  travelOutsideIndia?: boolean;
  /** null clears it (sent when outside-city is "no"). */
  travelRadiusKm?: number | null;
  weeklyAvailability?: WeeklyWindow[];
  panNumber?: string;
  aadhaarNumber?: string;
  consent?: true;
}

export interface CreateDraftInput {
  turnstileToken?: string;
  /** Honeypot: must stay empty. */
  website?: string;
}

export interface CreatedDraft {
  id: string;
  referenceCode: string;
  /** Shown once. Keep it in this browser only. */
  accessToken: string;
}

/** The tiny public view behind `GET /hiring/status`. */
export interface HiringStatusView {
  status: HiringStatus;
  reviewNote: string | null;
  interview: { scheduledAt: string; meetUrl: string } | null;
}

export interface HiringApiOptions extends Omit<ApiOptions, "getToken" | "headers"> {
  /** The applicant's access token (read at call time). */
  getAccessToken?: () => string | null;
}

export function createHiringApi({ getAccessToken, ...options }: HiringApiOptions = {}) {
  const send = createSender({
    ...options,
    // Public API: never attach a Firebase session.
    getToken: async () => null,
    headers: () => {
      const token = getAccessToken?.();
      const headers: Record<string, string> = {};
      if (token) headers["X-Hiring-Token"] = token;
      return headers;
    },
  });
  return {
    createDraft: (input: CreateDraftInput = {}) =>
      send<CreatedDraft>("POST", "/hiring/applications", { json: input }),
    getMine: () => send<HiringApplication>("GET", "/hiring/applications/me"),
    update: (input: UpdateHiringInput) =>
      send<HiringApplication>("PATCH", "/hiring/applications/me", { json: input }),
    /** Raw-body upload. `replace` replaces one document of a multi-document kind. */
    uploadDocument: (kind: DocumentKind, file: Blob, replace?: string) =>
      send<DocumentSummary>(
        "PUT",
        `/hiring/applications/me/documents/${enc(kind)}${replace ? `?replace=${enc(replace)}` : ""}`,
        { raw: file, contentType: file.type },
      ),
    deleteDocument: (documentId: string) =>
      send<void>("DELETE", `/hiring/applications/me/documents/${enc(documentId)}`),
    submit: () => send<HiringApplication>("POST", "/hiring/applications/me/submit"),
    /** Status by reference + token (the status page when this browser has no stored token). */
    status: (reference: string, token: string) =>
      send<HiringStatusView>("GET", `/hiring/status${query({ reference, token })}`),
  };
}

export type HiringApi = ReturnType<typeof createHiringApi>;

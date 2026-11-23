/**
 * Pandit API (Phase 3): hand-written types and functions mirroring docs/PHASE3_CONTRACT.md.
 * Same conventions as ./identity (thin fetch wrapper, IdentityApiError, no-store).
 */
import type { DocumentKind, PanditStatus } from "@/lib/pandit-constants";
import { createSender, enc, type ApiOptions } from "./send";

// ---------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------

export type DocumentReview = "uploaded" | "accepted" | "rejected";
export type BankStatus = "unverified" | "verified" | "failed";
export type Gender = "male" | "female" | "other";

export interface EducationEntry {
  degree: string;
  institution: string;
  year: number;
}

export interface DocumentSummary {
  id: string;
  kind: DocumentKind;
  mimeType: string;
  sizeBytes: number;
  review: DocumentReview;
  reviewNote: string | null;
  uploadedAt: string;
}

export interface BankSummary {
  accountHolder: string;
  bankName: string | null;
  ifsc: string;
  last4: string;
  status: BankStatus;
  statusNote: string | null;
  updatedAt: string;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface PanditApplication {
  id: string;
  status: PanditStatus;
  fullName: string | null;
  dateOfBirth: string | null;
  gender: Gender | null;
  bio: string | null;
  education: EducationEntry[];
  experienceYears: number | null;
  specializations: string[];
  languages: string[];
  serviceLocation: GeoPoint | null;
  serviceRadiusKm: number | null;
  serviceAddressText: string | null;
  panLast4: string | null;
  aadhaarProvided: boolean;
  isOnline: boolean;
  reviewNote: string | null;
  interview: { scheduledAt: string; meetUrl: string } | null;
  documents: DocumentSummary[];
  bank: BankSummary | null;
  checklist: { complete: boolean; missing: string[] };
  submittedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
}

/** PATCH /pandit/application body. Everything optional; `panNumber`/`aadhaarNumber` are write-only. */
export interface UpdateApplicationInput {
  fullName?: string;
  dateOfBirth?: string;
  gender?: Gender;
  bio?: string | null;
  education?: EducationEntry[];
  experienceYears?: number;
  specializations?: string[];
  languages?: string[];
  serviceLocation?: GeoPoint;
  serviceRadiusKm?: number;
  serviceAddressText?: string | null;
  panNumber?: string;
  aadhaarNumber?: string;
}

export interface BankInput {
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  bankName?: string;
}

export interface WeeklyWindow {
  /** 0 = Sunday. */
  weekday: number;
  /** "HH:MM" */
  start: string;
  end: string;
}

export interface BlockedDate {
  /** YYYY-MM-DD */
  date: string;
  reason: string | null;
}

export interface Availability {
  isOnline: boolean;
  weekly: WeeklyWindow[];
  blockedDates: BlockedDate[];
}

export interface TrainingModuleView {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  videoUrl: string;
  required: boolean;
  position: number;
  videoCompleted: boolean;
  quiz: {
    questionCount: number;
    passPercent: number;
    attempts: number;
    passed: boolean;
    bestScorePercent: number | null;
  } | null;
}

export interface PolicyView {
  id: string;
  kind: "pandit_agreement" | "code_of_conduct" | "privacy";
  version: number;
  title: string;
  bodyMarkdown: string;
  required: boolean;
  acknowledgedAt: string | null;
}

export interface TrainingOverview {
  modules: TrainingModuleView[];
  policies: PolicyView[];
  prerequisitesMet: boolean;
}

export interface QuizQuestion {
  id: string;
  text: string;
  options: string[];
}

export interface QuizAnswer {
  questionId: string;
  optionIndex: number;
}

export interface QuizResult {
  scorePercent: number;
  passed: boolean;
  attempts: number;
}

// ---------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------

export function createPanditApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    getApplication: () => send<PanditApplication>("GET", "/pandit/application"),
    /** 201 with a new application, or 200 with the existing one. */
    startApplication: () => send<PanditApplication>("POST", "/pandit/application"),
    updateApplication: (input: UpdateApplicationInput) =>
      send<PanditApplication>("PATCH", "/pandit/application", { json: input }),

    /** Raw-body upload. `replace` replaces one document of a multi-document kind. */
    uploadDocument: (kind: DocumentKind, file: Blob, replace?: string) =>
      send<DocumentSummary>(
        "PUT",
        `/pandit/application/documents/${enc(kind)}${replace ? `?replace=${enc(replace)}` : ""}`,
        { raw: file, contentType: file.type },
      ),
    deleteDocument: (documentId: string) =>
      send<void>("DELETE", `/pandit/application/documents/${enc(documentId)}`),

    saveBank: (input: BankInput) =>
      send<BankSummary>("PUT", "/pandit/application/bank", { json: input }),
    submit: () => send<PanditApplication>("POST", "/pandit/application/submit"),

    getAvailability: () => send<Availability>("GET", "/pandit/availability"),
    saveWeekly: async (windows: WeeklyWindow[]) =>
      (
        await send<{ weekly: WeeklyWindow[] }>("PUT", "/pandit/availability/weekly", {
          json: { windows },
        })
      ).weekly,
    saveBlockedDates: async (dates: BlockedDate[]) =>
      (
        await send<{ blockedDates: BlockedDate[] }>(
          "PUT",
          "/pandit/availability/blocked-dates",
          { json: { dates } },
        )
      ).blockedDates,
    setOnline: async (online: boolean) =>
      (
        await send<{ isOnline: boolean }>("PUT", "/pandit/availability/online", {
          json: { online },
        })
      ).isOnline,

    getTraining: () => send<TrainingOverview>("GET", "/pandit/training"),
    getQuiz: async (moduleId: string) =>
      (
        await send<{ questions: QuizQuestion[] }>(
          "GET",
          `/pandit/training/modules/${enc(moduleId)}/quiz`,
        )
      ).questions,
    completeVideo: (moduleId: string) =>
      send<TrainingModuleView>(
        "POST",
        `/pandit/training/modules/${enc(moduleId)}/video-complete`,
      ),
    submitQuiz: (moduleId: string, answers: QuizAnswer[]) =>
      send<QuizResult>("POST", `/pandit/training/modules/${enc(moduleId)}/quiz`, {
        json: { answers },
      }),
    acknowledgePolicy: (policyId: string) =>
      send<PolicyView>("POST", `/pandit/policies/${enc(policyId)}/acknowledge`),
  };
}

export type PanditApi = ReturnType<typeof createPanditApi>;

/** Shared instance for app code. */
export const panditApi: PanditApi = createPanditApi();

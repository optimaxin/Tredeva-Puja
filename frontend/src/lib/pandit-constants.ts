/**
 * Phase 3 constants. Specializations and languages are a fixed slug list until the Phase 4
 * catalog exists (docs/PHASE3_CONTRACT.md, decision 8). MUST match
 * backend/src/modules/pandits/constants.ts; display names live in messages `pandit.constants.*`.
 */
export const SPECIALIZATIONS = [
  "satyanarayan-katha",
  "griha-pravesh",
  "vastu-shanti",
  "navagraha-shanti",
  "rudrabhishek",
  "maha-mrityunjaya-jaap",
  "ganesh-puja",
  "lakshmi-puja",
  "durga-puja",
  "hanuman-puja",
  "kaal-sarp-dosh",
  "mangal-dosh",
  "pitru-paksha-shraddh",
  "vivah",
  "namkaran",
  "mundan",
  "upanayan",
  "bhoomi-pujan",
  "vahan-puja",
  "office-shop-puja",
  "sundarkand-path",
  "ramayan-path",
  "bhagwat-katha",
  "havan",
  "akhand-jaap",
] as const;
export type Specialization = (typeof SPECIALIZATIONS)[number];

export const LANGUAGES = [
  "hi",
  "en",
  "sa",
  "mr",
  "gu",
  "bn",
  "ta",
  "te",
  "kn",
  "ml",
  "pa",
  "or",
  "as",
  "ne",
] as const;
export type PanditLanguage = (typeof LANGUAGES)[number];

export const PANDIT_STATUSES = [
  "pending",
  "documents_submitted",
  "interview_scheduled",
  "trial_puja",
  "approved",
  "rejected",
  "suspended",
  "deactivated",
] as const;
export type PanditStatus = (typeof PANDIT_STATUSES)[number];

/** The happy path, in order: what the stepper on the dashboard shows. */
export const PROGRESS_STATUSES = [
  "pending",
  "documents_submitted",
  "interview_scheduled",
  "trial_puja",
  "approved",
] as const satisfies readonly PanditStatus[];

export const DOCUMENT_KINDS = [
  "photo",
  "aadhaar",
  "pan",
  "education",
  "experience",
  "other",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/** One current document each; the others allow up to MAX_MULTI_DOCUMENTS. */
export const SINGLE_DOCUMENT_KINDS = ["photo", "aadhaar", "pan"] as const;
export const MAX_MULTI_DOCUMENTS = 5;

export const ACCEPTED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export const LIMITS = {
  fullName: 100,
  bio: 1000,
  education: 10,
  degree: 120,
  institution: 160,
  specializations: 30,
  languages: 10,
  serviceAddressText: 300,
  accountHolder: 100,
  note: 1000,
  blockedDates: 120,
  windowsPerDay: 3,
} as const;

export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const AADHAAR_PATTERN = /^[0-9]{12}$/;

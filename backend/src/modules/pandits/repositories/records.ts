import type {
  BankStatus,
  DocumentKind,
  DocumentReview,
  Gender,
  InterviewOutcome,
  PanditStatus,
  PolicyKind,
} from '../../../db/schema/pandit-enums.js';
import type { EducationEntryRow, QuizQuestionRow } from '../../../db/schema/pandits.js';
import type { Role } from '../../../db/schema/enums.js';

export interface PanditRecord {
  id: string;
  userId: string;
  status: PanditStatus;
  fullName: string | null;
  /** YYYY-MM-DD */
  dateOfBirth: string | null;
  gender: Gender | null;
  bio: string | null;
  education: EducationEntryRow[];
  experienceYears: number | null;
  specializations: string[];
  languages: string[];
  serviceLatitude: number | null;
  serviceLongitude: number | null;
  serviceRadiusKm: number | null;
  serviceAddressText: string | null;
  /** Travel preferences copied from the hiring application (not exposed by the pandit API yet). */
  travelOutsideCity: boolean | null;
  travelOutsideIndia: boolean | null;
  travelRadiusKm: number | null;
  /** AES-GCM envelope. Never leaves the service layer. */
  panEnc: string | null;
  panHash: string | null;
  panLast4: string | null;
  /** sha256(pepper + number). */
  aadhaarHash: string | null;
  isOnline: boolean;
  reviewNote: string | null;
  submittedAt: Date | null;
  approvedAt: Date | null;
  createdAt: Date;
}

/** Fields an applicant (or approved pandit) can change. `undefined` = leave untouched. */
export interface PanditProfilePatch {
  fullName?: string | null;
  dateOfBirth?: string | null;
  gender?: Gender | null;
  bio?: string | null;
  education?: EducationEntryRow[];
  experienceYears?: number | null;
  specializations?: string[];
  languages?: string[];
  serviceLocation?: { latitude: number; longitude: number } | null;
  serviceRadiusKm?: number | null;
  serviceAddressText?: string | null;
  panEnc?: string;
  panHash?: string;
  panLast4?: string;
  aadhaarHash?: string;
}

export interface DocumentRecord {
  id: string;
  panditId: string;
  kind: DocumentKind;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  review: DocumentReview;
  reviewNote: string | null;
  createdAt: Date;
}

export interface BankRecord {
  id: string;
  panditId: string;
  accountHolder: string;
  /** AES-GCM envelope. */
  accountNumberEnc: string;
  accountLast4: string;
  ifsc: string;
  bankName: string | null;
  status: BankStatus;
  statusNote: string | null;
  updatedAt: Date;
}

export interface InterviewRecord {
  id: string;
  panditId: string;
  scheduledAt: Date;
  meetUrl: string;
  outcome: InterviewOutcome;
  note: string | null;
  createdAt: Date;
}

export interface StatusEventRecord {
  id: string;
  panditId: string;
  fromStatus: PanditStatus | null;
  toStatus: PanditStatus;
  action: string;
  note: string | null;
  actorUserId: string | null;
  createdAt: Date;
}

export interface WeeklyWindowRecord {
  weekday: number;
  /** HH:MM */
  start: string;
  end: string;
}

export interface BlockedDateRecord {
  date: string;
  reason: string | null;
}

/** A finished admin audit entry, written in the same transaction as the change it describes. */
export interface TxAudit {
  action: string;
  targetType: string;
  targetId: string;
  requestId: string | null;
  ip: string | null;
  /** Not yet redacted; the repository redacts before storing. */
  before: unknown;
  after: unknown;
}

export interface TrainingModuleRecord {
  id: string;
  slug: string;
  titleEn: string;
  titleHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  videoUrl: string;
  required: boolean;
  position: number;
  quiz: QuizQuestionRow[] | null;
  passPercent: number;
}

export interface TrainingProgressRecord {
  moduleId: string;
  videoCompletedAt: Date | null;
  attempts: number;
  bestScorePercent: number | null;
  passedAt: Date | null;
}

export interface PolicyRecord {
  id: string;
  kind: PolicyKind;
  version: number;
  titleEn: string;
  titleHi: string | null;
  bodyEn: string;
  bodyHi: string | null;
  required: boolean;
}

/** A policy row as the admin sees it (every version, with its timestamps). */
export interface AdminPolicyRecord extends PolicyRecord {
  effectiveAt: Date;
  createdAt: Date;
}

export type { Role };

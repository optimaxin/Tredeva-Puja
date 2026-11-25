import type { HiringStatus } from '../../../db/schema/hiring-enums.js';
import type { WeeklyWindowJson } from '../../../db/schema/hiring.js';
import type {
  DocumentKind,
  DocumentReview,
  Gender,
  InterviewOutcome,
} from '../../../db/schema/pandit-enums.js';
import type { EducationEntryRow } from '../../../db/schema/pandits.js';

export interface HiringRecord {
  id: string;
  referenceCode: string;
  status: HiringStatus;
  fullName: string | null;
  /** AES-GCM envelopes (same AAD labels as users.phone / users.email / pandit_profiles.pan). */
  phoneEnc: string | null;
  phoneHash: string | null;
  emailEnc: string | null;
  emailHash: string | null;
  city: string | null;
  state: string | null;
  /** YYYY-MM-DD */
  dateOfBirth: string | null;
  gender: Gender | null;
  bio: string | null;
  education: EducationEntryRow[];
  experienceYears: number | null;
  specializations: string[];
  languages: string[];
  /** Travel preferences. travelRadiusKm is only ever set while travelOutsideCity is true. */
  travelOutsideCity: boolean | null;
  travelOutsideIndia: boolean | null;
  travelRadiusKm: number | null;
  weeklyAvailability: WeeklyWindowJson[];
  panEnc: string | null;
  panHash: string | null;
  panLast4: string | null;
  /** sha256(pepper + number). The number is never stored. */
  aadhaarHash: string | null;
  consentAcceptedAt: Date | null;
  reviewNote: string | null;
  submittedAt: Date | null;
  userId: string | null;
  createdAt: Date;
}

/** Fields the applicant can change. `undefined` = leave untouched. */
export interface HiringPatch {
  fullName?: string | null;
  phoneEnc?: string;
  phoneHash?: string;
  emailEnc?: string | null;
  emailHash?: string | null;
  city?: string | null;
  state?: string | null;
  dateOfBirth?: string | null;
  gender?: Gender | null;
  bio?: string | null;
  education?: EducationEntryRow[];
  experienceYears?: number | null;
  specializations?: string[];
  languages?: string[];
  travelOutsideCity?: boolean | null;
  travelOutsideIndia?: boolean | null;
  travelRadiusKm?: number | null;
  weeklyAvailability?: WeeklyWindowJson[];
  panEnc?: string;
  panHash?: string;
  panLast4?: string;
  aadhaarHash?: string;
  consentAcceptedAt?: Date;
  consentIp?: string | null;
}

export interface HiringDocumentRecord {
  id: string;
  applicationId: string;
  kind: DocumentKind;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  review: DocumentReview;
  reviewNote: string | null;
  createdAt: Date;
}

export interface HiringEventRecord {
  id: string;
  applicationId: string;
  fromStatus: HiringStatus | null;
  toStatus: HiringStatus;
  action: string;
  note: string | null;
  actorUserId: string | null;
  createdAt: Date;
}

export interface HiringInterviewRecord {
  id: string;
  applicationId: string;
  scheduledAt: Date;
  meetUrl: string;
  outcome: InterviewOutcome;
  note: string | null;
  createdAt: Date;
}

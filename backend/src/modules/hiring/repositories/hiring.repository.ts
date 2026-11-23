import type { HiringStatus } from '../../../db/schema/hiring-enums.js';
import type { DocumentKind, DocumentReview } from '../../../db/schema/pandit-enums.js';
import type { Role } from '../../../db/schema/enums.js';
import type { TxAudit } from '../../pandits/repositories/records.js';
import type { HiringAction, HiringTransitionPlan } from '../hiring-state-machine.js';
import type {
  HiringDocumentRecord,
  HiringEventRecord,
  HiringInterviewRecord,
  HiringPatch,
  HiringRecord,
} from './records.js';

export const HIRING_REPOSITORY = Symbol('HIRING_REPOSITORY');

/** The PAN or Aadhaar hash already belongs to another open application or pandit. Never says whose. */
export class DuplicateHiringIdentityError extends Error {
  constructor(readonly field: 'pan' | 'aadhaar') {
    super(`duplicate ${field}`);
    this.name = 'DuplicateHiringIdentityError';
  }
}

/** The generated reference code collided with an existing one (astronomically rare): retry. */
export class ReferenceCodeTakenError extends Error {
  constructor() {
    super('reference code taken');
    this.name = 'ReferenceCodeTakenError';
  }
}

export interface SaveHiringDocumentInput {
  applicationId: string;
  kind: DocumentKind;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  replaceId?: string;
  maxPerMultiKind: number;
  /** The application must be in one of these statuses (checked under a row lock). */
  onlyStatuses: HiringStatus[];
}

export type SaveHiringDocumentResult =
  | { ok: true; document: HiringDocumentRecord; replaced: HiringDocumentRecord | null }
  | { ok: false; reason: 'locked' | 'limit' | 'replace_not_found' | 'not_found' };

export type RemoveHiringDocumentResult =
  { ok: true; document: HiringDocumentRecord } | { ok: false; reason: 'not_found' | 'locked' };

export interface HiringInterviewChange {
  kind: 'schedule';
  scheduledAt: Date;
  meetUrl: string;
  note: string | null;
}
export interface HiringInterviewClose {
  kind: 'close';
  outcome: 'passed' | 'failed';
  note: string | null;
}

export interface HiringTransitionInput {
  applicationId: string;
  action: HiringAction;
  from: HiringStatus;
  to: HiringStatus;
  effects: HiringTransitionPlan['effects'];
  /** null = the applicant themselves. */
  actorUserId: string | null;
  note: string | null;
  reviewNote?: string | null;
  interview?: HiringInterviewChange | HiringInterviewClose;
  audit?: TxAudit;
}

export type HiringTransitionResult =
  { ok: true; record: HiringRecord } | { ok: false; reason: 'not_found' | 'state_changed' };

export interface HiringDocumentReviewInput {
  applicationId: string;
  documentId: string;
  review: Exclude<DocumentReview, 'uploaded'>;
  note: string | null;
  reviewerId: string;
  audit: TxAudit;
}

export interface HiringListQuery {
  status?: HiringStatus;
  /** Case-insensitive name prefix OR an exact reference code. */
  q?: string;
  /** `submitted`: oldest submitted first (the review queue); `newest`: newest created first. */
  order: 'submitted' | 'newest';
  after?: { ts: string; id: string };
  limit: number;
}

export interface HiringListRow {
  record: HiringRecord;
  documentsAccepted: number;
  documentsTotal: number;
  cursorTs: string;
}

export interface CreateAccountInput {
  applicationId: string;
  firebaseUid: string;
  displayName: string | null;
  loginEmailEnc: string;
  loginEmailHash: string;
  /** Firebase tokensValidAfterTime when the temporary password was issued; null when unknown. */
  passwordBaselineAt: Date | null;
  actorUserId: string;
  /** The application must still be `passed` (checked under a row lock). */
  audit: TxAudit;
}

export type CreateAccountResult =
  | { ok: true; userId: string; panditId: string; roles: Role[] }
  | {
      ok: false;
      reason: 'not_found' | 'state_changed' | 'email_in_use' | 'uid_in_use' | 'duplicate_identity';
    };

export interface MarkPasswordIssuedInput {
  userId: string;
  baselineAt: Date | null;
  actorUserId: string;
  audit: TxAudit;
}

export interface HiringRepository {
  create(input: { referenceCode: string; accessTokenHash: string }): Promise<HiringRecord>;
  findById(id: string): Promise<HiringRecord | null>;
  findByTokenHash(hash: string): Promise<HiringRecord | null>;
  findByReference(referenceCode: string): Promise<HiringRecord | null>;
  /**
   * Applies `patch` only while the status is in `onlyStatuses` (atomic). Null when missing/locked.
   * Throws DuplicateHiringIdentityError when a PAN/Aadhaar hash belongs to another open application
   * or to an existing pandit.
   */
  update(
    id: string,
    patch: HiringPatch,
    onlyStatuses: HiringStatus[],
  ): Promise<HiringRecord | null>;

  listDocuments(applicationId: string): Promise<HiringDocumentRecord[]>;
  findDocument(applicationId: string, documentId: string): Promise<HiringDocumentRecord | null>;
  saveDocument(input: SaveHiringDocumentInput): Promise<SaveHiringDocumentResult>;
  removeDocument(
    applicationId: string,
    documentId: string,
    onlyStatuses: HiringStatus[],
  ): Promise<RemoveHiringDocumentResult>;
  reviewDocument(input: HiringDocumentReviewInput): Promise<HiringDocumentRecord | null>;

  /** THE one place an application's status changes (optimistic `where status = from`). */
  transition(input: HiringTransitionInput): Promise<HiringTransitionResult>;

  listEvents(applicationId: string): Promise<HiringEventRecord[]>;
  listInterviews(applicationId: string): Promise<HiringInterviewRecord[]>;
  adminList(query: HiringListQuery): Promise<HiringListRow[]>;
  counts(): Promise<Record<HiringStatus, number>>;

  /**
   * One transaction: lock the `passed` application, insert the user (must_change_password) + roles
   * customer & pandit, insert the pandit profile at `trial_puja` pre-filled from the application,
   * copy documents (accepted) and weekly windows, write the `account_created` events on both sides,
   * mark the application `account_created` with its user, and write the admin audit row.
   */
  createAccount(input: CreateAccountInput): Promise<CreateAccountResult>;
  /** Sets must_change_password and the baseline, with the audit row, in one transaction. */
  markPasswordIssued(input: MarkPasswordIssuedInput): Promise<boolean>;
}

import type {
  DocumentKind,
  DocumentReview,
  BankStatus,
  InterviewOutcome,
  PanditStatus,
} from '../../../db/schema/pandit-enums.js';
import type { Role } from '../../../db/schema/enums.js';
import type { PanditAction, TransitionPlan } from '../verification-state-machine.js';
import type {
  BankRecord,
  BlockedDateRecord,
  DocumentRecord,
  InterviewRecord,
  PanditProfilePatch,
  PanditRecord,
  StatusEventRecord,
  TxAudit,
  WeeklyWindowRecord,
} from './records.js';

export const PANDITS_REPOSITORY = Symbol('PANDITS_REPOSITORY');

/** The PAN or Aadhaar hash already belongs to another application. Never says whose. */
export class DuplicateIdentityError extends Error {
  constructor(readonly field: 'pan' | 'aadhaar') {
    super(`duplicate ${field}`);
    this.name = 'DuplicateIdentityError';
  }
}

export interface SaveDocumentInput {
  panditId: string;
  kind: DocumentKind;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  /** Replaces this document (same pandit and kind) in the same transaction. */
  replaceId?: string;
  /** Max documents of a multi-document kind (photo/aadhaar/pan are always exactly one). */
  maxPerMultiKind: number;
  /** The application must be in one of these statuses (checked under a row lock). */
  onlyStatuses: PanditStatus[];
}

export type SaveDocumentResult =
  | { ok: true; document: DocumentRecord; replaced: DocumentRecord | null }
  | { ok: false; reason: 'locked' | 'limit' | 'replace_not_found' | 'not_found' };

export type RemoveDocumentResult =
  { ok: true; document: DocumentRecord } | { ok: false; reason: 'not_found' | 'locked' };

export interface SaveBankInput {
  accountHolder: string;
  accountNumberEnc: string;
  accountLast4: string;
  ifsc: string;
  bankName: string | null;
  status: BankStatus;
  statusNote: string | null;
}

export interface InterviewChange {
  /** Creates the open interview or, when one is already open, updates it (a re-schedule). */
  kind: 'schedule';
  scheduledAt: Date;
  meetUrl: string;
  note: string | null;
}
export interface InterviewClose {
  /** Closes the open interview with this outcome. */
  kind: 'close';
  outcome: Exclude<InterviewOutcome, 'scheduled'>;
  note: string | null;
}

export interface TransitionInput {
  panditId: string;
  action: PanditAction;
  from: PanditStatus;
  to: PanditStatus;
  effects: TransitionPlan['effects'];
  /** null = the pandit themselves. */
  actorUserId: string | null;
  note: string | null;
  /** New `review_note` (the latest admin note shown to the pandit); undefined leaves it alone. */
  reviewNote?: string | null;
  interview?: InterviewChange | InterviewClose;
  /** Admin audit row written in the same transaction (omit for the pandit's own submit). */
  audit?: TxAudit;
}

export type TransitionResult =
  | {
      ok: true;
      profile: PanditRecord;
      /** The user's roles after the change; null when no role effect applied. */
      roles: Role[] | null;
      firebaseUid: string;
    }
  | { ok: false; reason: 'not_found' | 'state_changed' };

export interface AdminListQuery {
  status?: PanditStatus;
  /** Case-insensitive name prefix. */
  q?: string;
  /** `submitted`: oldest submitted first (the review queue); `newest`: newest created first. */
  order: 'submitted' | 'newest';
  after?: { ts: string; id: string };
  limit: number;
}

export interface AdminListRow {
  record: PanditRecord;
  documentsAccepted: number;
  documentsTotal: number;
  /** Sort key at full precision (ISO string), for the page cursor. */
  cursorTs: string;
}

export interface DocumentReviewInput {
  panditId: string;
  documentId: string;
  review: Exclude<DocumentReview, 'uploaded'>;
  note: string | null;
  reviewerId: string;
  audit: TxAudit;
}

export interface BankStatusInput {
  panditId: string;
  status: Exclude<BankStatus, 'unverified'>;
  note: string | null;
  actorId: string;
  audit: TxAudit;
}

export interface PanditsRepository {
  findById(id: string): Promise<PanditRecord | null>;
  findByUserId(userId: string): Promise<PanditRecord | null>;
  /** Creates a `pending` application, or returns the existing one (created: false). */
  create(userId: string): Promise<{ record: PanditRecord; created: boolean }>;
  /**
   * Applies `patch` only while the status is in `onlyStatuses` (checked atomically in the UPDATE).
   * Returns null when the row is missing or in another status. Throws DuplicateIdentityError.
   */
  update(
    id: string,
    patch: PanditProfilePatch,
    onlyStatuses: PanditStatus[],
  ): Promise<PanditRecord | null>;

  listDocuments(panditId: string): Promise<DocumentRecord[]>;
  findDocument(panditId: string, documentId: string): Promise<DocumentRecord | null>;
  saveDocument(input: SaveDocumentInput): Promise<SaveDocumentResult>;
  removeDocument(
    panditId: string,
    documentId: string,
    onlyStatuses: PanditStatus[],
  ): Promise<RemoveDocumentResult>;
  /** Review + audit row in one transaction. Null when the document does not exist for this pandit. */
  reviewDocument(input: DocumentReviewInput): Promise<DocumentRecord | null>;

  findBank(panditId: string): Promise<BankRecord | null>;
  /** Insert or replace the bank account while the status is in `onlyStatuses`; null when locked. */
  saveBank(
    panditId: string,
    data: SaveBankInput,
    onlyStatuses: PanditStatus[],
  ): Promise<BankRecord | null>;
  /** Manual admin verification + audit row in one transaction. Null when there is no bank account. */
  setBankStatus(input: BankStatusInput): Promise<BankRecord | null>;

  listEvents(panditId: string): Promise<StatusEventRecord[]>;
  listInterviews(panditId: string): Promise<InterviewRecord[]>;

  getAvailability(
    panditId: string,
  ): Promise<{ weekly: WeeklyWindowRecord[]; blocked: BlockedDateRecord[] }>;
  replaceWeekly(panditId: string, windows: WeeklyWindowRecord[]): Promise<void>;
  replaceBlocked(panditId: string, dates: BlockedDateRecord[]): Promise<void>;
  /** Null when the pandit is not `approved` (the UPDATE is guarded by status). */
  setOnline(panditId: string, online: boolean): Promise<PanditRecord | null>;

  /**
   * THE one place a verification status changes. In one transaction: `UPDATE ... WHERE status = from`
   * (0 rows -> state_changed), status event, interview change, role grant/revoke + forced offline,
   * and the admin audit row. Any failure rolls everything back.
   */
  transition(input: TransitionInput): Promise<TransitionResult>;

  adminList(query: AdminListQuery): Promise<AdminListRow[]>;
  counts(): Promise<Record<PanditStatus, number>>;
}

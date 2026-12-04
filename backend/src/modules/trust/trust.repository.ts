import type { TrustFlagKind, TrustFlagStatus, TrustSeverity } from '../../db/schema/realtime.js';
import type { AuditBuilder, CrudResult } from '../bookings/repositories/bookings.repository.js';

export const TRUST_REPOSITORY = Symbol('TRUST_REPOSITORY');

export interface TrustFlagRecord {
  id: string;
  /** Null for anomaly flags and review-call flags without a booking (0023). */
  bookingId: string | null;
  userId: string;
  messageId: string | null;
  /** The pandit the flag is about (0023). */
  subjectPanditId: string | null;
  /** Unique per kind when not null (0023). */
  dedupeKey: string | null;
  kind: TrustFlagKind;
  severity: TrustSeverity;
  /** Matched categories only, never raw text. */
  evidence: Record<string, unknown>;
  status: TrustFlagStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  createdAt: Date;
}

export type NewTrustFlag = Pick<
  TrustFlagRecord,
  'bookingId' | 'userId' | 'messageId' | 'kind' | 'severity' | 'evidence' | 'createdAt'
> &
  Partial<Pick<TrustFlagRecord, 'subjectPanditId' | 'dedupeKey'>>;

export interface TrustListQuery {
  status?: TrustFlagStatus;
  kind?: TrustFlagKind;
  /** Flags about this pandit profile (subject_pandit_id). */
  subjectPanditId?: string;
  after?: { ts: Date; id: string };
  limit: number;
}

export interface TrustResolution {
  status: Exclude<TrustFlagStatus, 'open'>;
  note: string | null;
  reviewerId: string;
  at: Date;
}

export interface TrustRepository {
  /** One flag per (message, kind) and per (kind, dedupeKey): a retry returns the existing flag (`created: false`). */
  createFlag(flag: NewTrustFlag): Promise<{ flag: TrustFlagRecord; created: boolean }>;
  countByUserBooking(bookingId: string, userId: string, kind: TrustFlagKind): Promise<number>;
  /** Raises every OPEN flag of the user in the booking to `high`; returns how many changed. */
  escalateOpen(bookingId: string, userId: string, kind: TrustFlagKind): Promise<number>;
  /** Newest first. */
  list(query: TrustListQuery): Promise<TrustFlagRecord[]>;
  find(id: string): Promise<TrustFlagRecord | null>;
  /** Resolves the flag and writes the admin audit row in the same transaction. */
  resolveAudited(
    id: string,
    resolution: TrustResolution,
    audit: AuditBuilder<TrustFlagRecord>,
  ): Promise<CrudResult<TrustFlagRecord, 'not_found'>>;
}

import type {
  MysteryShopOutcome,
  MysteryShopStatus,
  PenaltyKind,
  PenaltyStatus,
} from '../../db/schema/trust-v1.js';
import type { AuditBuilder, CrudResult } from '../bookings/repositories/bookings.repository.js';

/** Persistence of trust v1 (rules, mystery shops, penalties, anomaly queries). Phase 9c. */
export const TRUST_OPS_REPOSITORY = Symbol('TRUST_OPS_REPOSITORY');

export interface TrustRulesValues {
  rejectWindowDays: number;
  rejectMinOffers: number;
  rejectRatioBps: number;
  repeatMinCompleted: number;
  repeatWindowDays: number;
  repeatGapDays: number;
  penaltyWindowDays: number;
  penaltyStep1Paise: number;
  penaltyStep2Paise: number;
}

export interface TrustRulesRecord extends TrustRulesValues {
  version: number;
  isActive: boolean;
  /** True until an admin saves the rules (the seeded numbers are placeholders). */
  isPlaceholder: boolean;
  createdBy: string | null;
  createdAt: Date;
}

/** Anomaly (a): a pandit who is online but rejects or lets expire most offers. Counts only. */
export interface RejectingPanditHit {
  panditId: string;
  userId: string;
  offers: number;
  rejectedOrExpired: number;
}

/** Anomaly (b): a customer-pandit pair that stopped booking together while both stayed active. Ids and counts only. */
export interface RepeatDropHit {
  customerId: string;
  panditId: string;
  panditUserId: string;
  completed: number;
  lastCompletedAt: Date;
}

export interface MysteryShopRecord {
  id: string;
  panditId: string;
  bookingId: string | null;
  shopperUserId: string;
  /** YYYY-MM-DD */
  dueDate: string;
  checklist: string;
  status: MysteryShopStatus;
  outcome: MysteryShopOutcome | null;
  notes: string | null;
  completedAt: Date | null;
  flagId: string | null;
  createdBy: string;
  createdAt: Date;
}

export type NewMysteryShop = Pick<
  MysteryShopRecord,
  'panditId' | 'bookingId' | 'shopperUserId' | 'dueDate' | 'checklist' | 'createdBy' | 'createdAt'
>;

export interface MysteryShopQuery {
  status?: MysteryShopStatus;
  shopperUserId?: string;
  panditId?: string;
  after?: { ts: Date; id: string };
  limit: number;
}

export interface MysteryShopCompletion {
  outcome: MysteryShopOutcome;
  notes: string | null;
  at: Date;
  flagId: string | null;
}

export interface PenaltyRecord {
  id: string;
  panditId: string;
  flagId: string;
  proposedBy: string;
  reason: string;
  status: PenaltyStatus;
  proposedStep: number;
  step: number | null;
  kind: PenaltyKind | null;
  deductionPaise: number | null;
  rulesVersion: number | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  appliedAt: Date | null;
  createdAt: Date;
}

export type NewPenalty = Pick<PenaltyRecord, 'panditId' | 'flagId' | 'proposedBy' | 'reason' | 'proposedStep' | 'createdAt'>;

export interface PenaltyQuery {
  status?: PenaltyStatus;
  panditId?: string;
  after?: { ts: Date; id: string };
  limit: number;
}

export type PenaltyDecision =
  | { approve: false; by: string; note: string | null; at: Date }
  | {
      approve: true;
      by: string;
      note: string | null;
      at: Date;
      step: number;
      kind: PenaltyKind;
      deductionPaise: number;
      rulesVersion: number;
    };

export interface TrustOpsRepository {
  // ------------------------------------------------------------------ rules
  activeRules(): Promise<TrustRulesRecord>;
  /** Inserts a new version, deactivates the old one and audits, in one transaction. */
  saveRules(
    values: TrustRulesValues,
    actorId: string,
    at: Date,
    audit: AuditBuilder<TrustRulesRecord>,
  ): Promise<TrustRulesRecord>;

  // ---------------------------------------------------------------- anomaly
  /** Online pandits with >= minOffers resolved offers since `since`, of which >= ratioBps were rejected or expired. */
  findRejectingPandits(since: Date, rules: TrustRulesRecord): Promise<RejectingPanditHit[]>;
  /** Pairs with >= repeatMinCompleted completed bookings in the window that then went quiet while both stayed active. */
  findRepeatThenDrop(now: Date, rules: TrustRulesRecord): Promise<RepeatDropHit[]>;

  // ---------------------------------------------------------- mystery shops
  createShop(shop: NewMysteryShop, audit: AuditBuilder<MysteryShopRecord>): Promise<MysteryShopRecord>;
  findShop(id: string): Promise<MysteryShopRecord | null>;
  /** Soonest due first (status, due_date, id). */
  listShops(query: MysteryShopQuery): Promise<MysteryShopRecord[]>;
  /** `assigned -> done` once; a second call is `not_assigned`. */
  completeShop(
    id: string,
    completion: MysteryShopCompletion,
    actorId: string,
    audit: AuditBuilder<MysteryShopRecord>,
  ): Promise<CrudResult<MysteryShopRecord, 'not_found' | 'not_assigned'>>;
  cancelShop(id: string, actorId: string, audit: AuditBuilder<MysteryShopRecord>): Promise<CrudResult<MysteryShopRecord, 'not_found' | 'not_assigned'>>;

  // -------------------------------------------------------------- penalties
  /** `duplicate` when the flag already has a live (proposed or approved) penalty. */
  createPenalty(p: NewPenalty, audit: AuditBuilder<PenaltyRecord>): Promise<CrudResult<PenaltyRecord, 'duplicate'>>;
  findPenalty(id: string): Promise<PenaltyRecord | null>;
  listPenalties(query: PenaltyQuery): Promise<PenaltyRecord[]>;
  /** Approved penalties of the pandit decided at or after `since`. */
  countApprovedSince(panditId: string, since: Date): Promise<number>;
  /** Compare-and-set `proposed -> approved | rejected` with the audit row in the same transaction. */
  decidePenalty(
    id: string,
    decision: PenaltyDecision,
    audit: AuditBuilder<PenaltyRecord>,
  ): Promise<CrudResult<PenaltyRecord, 'not_found' | 'not_proposed' | 'self_approval'>>;
  markApplied(id: string, at: Date): Promise<void>;
  /** Approved penalties whose effects have not all run yet (oldest first). */
  listUnapplied(limit: number): Promise<PenaltyRecord[]>;
  /** A pandit's own approved penalties, newest first (the pandit sees reason text, never the proposer). */
  listApprovedForPandit(
    panditId: string,
    limit: number,
    after?: { ts: Date; id: string },
  ): Promise<PenaltyRecord[]>;
}

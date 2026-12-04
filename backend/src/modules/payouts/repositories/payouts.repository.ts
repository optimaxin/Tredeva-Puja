import type {
  BatchStatus,
  DeductionStatus,
  EarningKind,
  EarningStatus,
  PayoutConfigData,
  PayoutProviderName,
  PayoutStatus,
} from '../constants.js';
import type { LedgerLine } from '../ledger.js';
import type { PlanLine } from '../earning-math.js';
import type { ProviderPayoutStatus } from '../provider/payout-provider.js';

export const PAYOUTS_REPOSITORY = Symbol('PAYOUTS_REPOSITORY');

export interface PayoutConfigRecord {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  data: PayoutConfigData;
  createdBy: string | null;
  createdAt: Date;
  note: string | null;
}

export interface EarningRecord {
  id: string;
  panditId: string;
  bookingId: string | null;
  kind: EarningKind;
  status: EarningStatus;
  /** Snapshot: later config edits never rewrite history (null for bonuses). */
  configVersion: number | null;
  taxablePaise: number | null;
  shareBps: number | null;
  amountPaise: number;
  payableAt: Date;
  refType: string | null;
  refId: string | null;
  payoutId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EarningItem extends EarningRecord {
  bookingCode: string | null;
  pujaName: string | null;
}

export interface DeductionRecord {
  id: string;
  panditId: string;
  amountPaise: number;
  recoveredPaise: number;
  reason: string;
  refType: string;
  refId: string;
  status: DeductionStatus;
  waivedBy: string | null;
  waiveReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BatchRecord {
  id: string;
  batchKey: string;
  status: BatchStatus;
  payoutCount: number;
  totalNetPaise: number;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
}

export interface PayoutRecord {
  id: string;
  batchId: string;
  panditId: string;
  bankAccountId: string | null;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
  status: PayoutStatus;
  provider: PayoutProviderName;
  providerPayoutId: string | null;
  utr: string | null;
  failureReason: string | null;
  /** Bumped by an admin retry after a definitive failure: a new idempotency key. */
  keySeq: number;
  /** Provider calls started under the current key (a transient failure may retry once with the same key). */
  sendTries: number;
  ledgered: boolean;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BatchDetail extends BatchRecord {
  payouts: PayoutRecord[];
}

export interface LedgerRecord extends LedgerLine {
  id: number;
  entryGroup: string;
  createdAt: Date;
}

export interface TxAudit {
  action: string;
  targetType: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  ip: string | null;
}

export interface OutboxDraft {
  topic: string;
  payload: Record<string, unknown>;
  dedupeKey?: string;
  availableAt?: Date;
}

export interface CursorPage {
  after?: { at: string; id: string };
  fetchLimit: number;
}

export interface BankForPayout {
  bankAccountId: string;
  holder: string;
  accountNumberEnc: string;
  ifsc: string;
}

export interface ClaimedPayout {
  payout: PayoutRecord;
  bank: BankForPayout;
  /** The provider idempotency key to use for this call. */
  idempotencyKey: string;
}

export interface ProviderStateInput {
  /** Match by the provider's id first, else by our own `payouts.id` (the reference). */
  providerPayoutId: string | null;
  reference: string | null;
  status: ProviderPayoutStatus;
  utr: string | null;
  failureReason: string | null;
  /** Which provider reported it (stored on the first report). */
  provider: PayoutProviderName;
}

export interface ProviderStateResult {
  payout: PayoutRecord | null;
  changed: boolean;
}

export interface ReleaseOutcome {
  released: EarningRecord[];
}

export interface PayoutsRepository {
  // ------------------------------------------------------------ config
  getActiveConfig(): Promise<PayoutConfigRecord>;
  listConfigVersions(limit: number): Promise<PayoutConfigRecord[]>;
  /** Inserts a NEW active version (is_placeholder false) and deactivates the old one, with its audit row, atomically. */
  saveConfig(
    data: PayoutConfigData,
    actorId: string,
    note: string | null,
    audit: Omit<TxAudit, 'before' | 'after' | 'targetId' | 'action' | 'targetType'>,
  ): Promise<PayoutConfigRecord>;

  // ------------------------------------------------------------ earnings
  /**
   * Creates the earning of a COMPLETED booking with a pandit (idempotent: unique booking_id). Snapshots the active config.
   * Returns `created: false` for a booking that already has one, is not completed, or has no pandit.
   * Also enqueues the delayed release job (outbox, `availableAt = payable_at`) in the same transaction. A hold of 0 h is
   * released at once.
   */
  createEarningForBooking(
    bookingId: string,
  ): Promise<{ created: boolean; earning: EarningRecord | null }>;
  /** Completed bookings with a pandit and no earning yet (the reconcile safety net). */
  listCompletedBookingsWithoutEarning(limit: number): Promise<string[]>;
  /** held -> payable for earnings whose `payable_at <= now` (or one earning id), writing one ledger group each. */
  releaseDue(now: Date, opts?: { earningId?: string; limit?: number }): Promise<ReleaseOutcome>;
  /** Bookings that were refunded and still have an earning that needs action (cancel, or clawback when paid). */
  listRefundedBookingsNeedingAction(limit: number): Promise<string[]>;
  /**
   * The booking was refunded: held/payable/failed earning -> cancelled (a payable one writes a reversal ledger group);
   * a PAID earning creates a `clawback` deduction of its amount (idempotent). A batched earning is left alone until paid.
   */
  applyRefund(bookingId: string): Promise<{ cancelled: number; clawbacks: number }>;
  listEarnings(filter: {
    panditId?: string;
    status?: EarningStatus;
    kind?: EarningKind;
    page: CursorPage;
  }): Promise<EarningItem[]>;
  earningTotals(panditId: string): Promise<{
    pendingPaise: number;
    paidPaise: number;
    deductionsOpenPaise: number;
  }>;
  findPanditIdByUserId(userId: string): Promise<string | null>;

  // ------------------------------------------------------------ deductions / bonuses
  /** Idempotent on (reason, refType, refId). */
  createDeduction(input: {
    panditId: string;
    amountPaise: number;
    reason: string;
    refType: string;
    refId: string;
  }): Promise<{ applied: boolean; deduction: DeductionRecord }>;
  /** A `kind='bonus'` earning inserted directly `payable` (ledger release group written). Idempotent on (refType, refId). */
  createBonus(input: {
    panditId: string;
    amountPaise: number;
    refType: string;
    refId: string;
  }): Promise<{ applied: boolean }>;
  listDeductions(filter: {
    panditId?: string;
    status?: DeductionStatus;
    page: CursorPage;
  }): Promise<DeductionRecord[]>;
  /** open -> waived with a reason; audited in the same transaction. Returns null if not found; throws via `current` check. */
  waiveDeduction(
    id: string,
    actorId: string,
    reason: string,
    audit: { requestId: string | null; ip: string | null },
  ): Promise<{ result: 'waived' | 'not_found' | 'not_open'; deduction: DeductionRecord | null }>;

  // ------------------------------------------------------------ batches
  /**
   * Builds a DRAFT batch in one transaction: locks the payable earnings and open deductions, plans (pure `planBatch`),
   * marks the earnings `batched`, records the deduction applications, creates one payout per line. `batchKey` is unique:
   * a second call with the same key returns the existing batch with `created: false` (idempotent per ISO week).
   * Returns `{ batch: null }` when nobody qualifies (nothing is written, the key stays free).
   */
  createDraftBatch(input: {
    batchKey: string;
    createdBy: string | null;
    minPayoutPaise: number;
    plan?: (lines: PlanLine[]) => PlanLine[];
  }): Promise<{ batch: BatchDetail | null; created: boolean }>;
  getBatch(id: string): Promise<BatchDetail | null>;
  listBatches(filter: { status?: BatchStatus; page: CursorPage }): Promise<BatchRecord[]>;
  /**
   * draft -> approved + audit row; net>0 payouts become `scheduled` and a `payout.send` outbox row each is written in the SAME
   * transaction; net 0 (settlement-only) payouts are settled immediately (ledger group, earnings paid). Money moves only here.
   */
  approveBatch(
    id: string,
    actorId: string,
    audit: { requestId: string | null; ip: string | null },
  ): Promise<{ result: 'approved' | 'not_found' | 'not_draft'; batch: BatchDetail | null }>;
  /** draft -> cancelled: earnings back to payable, deduction applications reversed, payouts cancelled. */
  cancelBatch(
    id: string,
    actorId: string,
    reason: string | null,
    audit: { requestId: string | null; ip: string | null },
  ): Promise<{ result: 'cancelled' | 'not_found' | 'not_draft'; batch: BatchDetail | null }>;

  // ------------------------------------------------------------ payouts
  getPayout(id: string): Promise<PayoutRecord | null>;
  listPayouts(filter: {
    status?: PayoutStatus;
    panditId?: string;
    batchId?: string;
    page: CursorPage;
  }): Promise<PayoutRecord[]>;
  /**
   * Compare-and-set before the provider call: the payout's batch must be `approved` and the payout `scheduled` (first try) or
   * `sending` with sendTries < 2 (one retry with the SAME key). Returns null otherwise (already sent, cancelled, or exhausted).
   * Also loads the verified bank account (null `bank` is a failure: the payout is marked failed `no_verified_bank`).
   */
  claimForSend(id: string): Promise<{ claimed: ClaimedPayout | null; reason?: string }>;
  /** Applies a provider state (REST response or webhook) with the monotonic rules and the earnings / ledger side effects. */
  applyProviderState(input: ProviderStateInput): Promise<ProviderStateResult>;
  /** The provider refused the payout outright (nothing created): payout failed, earnings failed. */
  markPayoutFailed(id: string, reason: string): Promise<PayoutRecord | null>;
  /** Admin retry: failed (new key, earnings failed->batched) or stuck sending (same key). Returns the new state. */
  retryPayout(
    id: string,
    actorId: string,
    audit: { requestId: string | null; ip: string | null },
  ): Promise<{ result: 'retried' | 'not_found' | 'not_retryable'; payout: PayoutRecord | null }>;
  /** Scheduled payouts of approved batches with no send job proof: the reconcile re-enqueues them (idempotent job id). */
  listPayoutsToSend(limit: number): Promise<PayoutRecord[]>;
  /** Payouts sent to the provider and not final for a while (the reconcile fetches them). */
  listPayoutsInFlight(olderThan: Date, limit: number): Promise<PayoutRecord[]>;

  // ------------------------------------------------------------ ledger
  listLedger(filter: {
    account?: string;
    refId?: string;
    page: CursorPage;
  }): Promise<LedgerRecord[]>;
  ledgerBalances(): Promise<{ accountKind: string; debitPaise: number; creditPaise: number }[]>;

  // ------------------------------------------------------------ outbox
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

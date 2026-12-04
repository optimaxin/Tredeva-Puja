/** Phase 9b domain constants. The SQL checks in 0022_payouts.sql mirror these lists. */
export const EARNING_KINDS = ['earning', 'bonus'] as const;
export type EarningKind = (typeof EARNING_KINDS)[number];

/** held -> payable -> batched -> paid; failed (payout bounced) goes back to batched on admin retry; cancelled (refunded before payout). */
export const EARNING_STATUSES = [
  'held',
  'payable',
  'batched',
  'paid',
  'failed',
  'cancelled',
] as const;
export type EarningStatus = (typeof EARNING_STATUSES)[number];

export const BATCH_STATUSES = ['draft', 'approved', 'completed', 'cancelled'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

/**
 * scheduled: approved, not yet sent. sending: the provider call started (may be ambiguous). queued | processing | processed
 * | failed | reversed: the provider's state. cancelled: its batch was cancelled while still a draft.
 */
export const PAYOUT_STATUSES = [
  'scheduled',
  'sending',
  'queued',
  'processing',
  'processed',
  'failed',
  'reversed',
  'cancelled',
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const PAYOUT_PROVIDERS = ['fake', 'razorpay', 'none'] as const;
export type PayoutProviderName = (typeof PAYOUT_PROVIDERS)[number];

export const DEDUCTION_REASONS = ['penalty', 'clawback', 'adjustment'] as const;
export const DEDUCTION_REF_TYPES = ['penalty', 'booking', 'admin'] as const;
export const DEDUCTION_STATUSES = ['open', 'recovered', 'waived'] as const;
export type DeductionStatus = (typeof DEDUCTION_STATUSES)[number];

export const BONUS_REF_TYPES = ['milestone', 'admin'] as const;

/** The queue jobs of this slice (names are also the outbox topics where marked). */
export const PAYOUT_JOB = {
  /** outbox topic: one per booking that completed. */
  earningCreate: 'earning.create',
  /** delayed job, jobId `earning:<id>`, available at payable_at. */
  releaseHold: 'payout.release-hold',
  /** outbox topic: one per payout of an approved batch. */
  send: 'payout.send',
  /** repeatable: acts only on IST Monday >= 10:00, idempotent per ISO week. */
  weeklyBatch: 'payouts.weekly-batch',
  reconcile: 'payouts.reconcile',
} as const;

export interface PayoutConfigData {
  /** Pandit's share of the booking's taxable (pre-GST) amount, basis points. */
  panditShareBps: number;
  holdHours: number;
  /** Smaller net balances carry forward. */
  minPayoutPaise: number;
  /** Reserved: no bonus rule yet (milestone bonuses come from rewards through BONUS_PORT). */
  bonus: null;
}

/** Placeholders (business numbers still open): 75 % share, 48 h hold, Rs 100 minimum. */
export const PLACEHOLDER_PAYOUT_CONFIG: PayoutConfigData = {
  panditShareBps: 7500,
  holdHours: 48,
  minPayoutPaise: 10_000,
  bonus: null,
};

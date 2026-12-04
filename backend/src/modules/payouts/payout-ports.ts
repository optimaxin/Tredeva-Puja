/** Phase 9 cross-slice ports. Owner: 9b (payouts) provides both; 9c (penalties) and 9d (milestone bonus) consume them. */
export const DEDUCTION_PORT = Symbol('DEDUCTION_PORT');
export const BONUS_PORT = Symbol('BONUS_PORT');

export interface DeductionInput {
  panditId: string;
  /** Positive integer paise taken from the pandit's next payouts (carried forward until fully recovered). */
  amountPaise: number;
  reason: 'penalty' | 'clawback' | 'adjustment';
  refType: 'penalty' | 'booking' | 'admin';
  refId: string;
}

export interface DeductionPort {
  /** Idempotent on (reason, refType, refId). */
  createDeduction(input: DeductionInput): Promise<{ applied: boolean }>;
}

export interface BonusInput {
  panditId: string;
  amountPaise: number;
  refType: 'milestone' | 'admin';
  refId: string;
}

export interface BonusPort {
  /** Adds a payable bonus earning (no 48 h hold). Idempotent on (refType, refId). */
  creditBonus(input: BonusInput): Promise<{ applied: boolean }>;
}

import type { PenaltyKind } from '../../db/schema/trust-v1.js';
import type { TrustRulesValues } from './trust-ops.repository.js';

export interface LadderPlan {
  step: 1 | 2 | 3;
  kind: PenaltyKind;
  /** Paise taken from the pandit's payouts. Step 3 has none (open deductions stay). */
  deductionPaise: number;
}

/** The step a new penalty takes: one above the approved penalties inside the window, capped at 3. */
export const ladderStep = (approvedInWindow: number): 1 | 2 | 3 => (Math.min(3, Math.max(0, approvedInWindow) + 1) as 1 | 2 | 3);

/** Step 1 = warning + deduction, step 2 = suspension + deduction, step 3 = deactivation (docs/PHASE9_CONTRACT.md 9c.4). */
export function ladderPlan(step: 1 | 2 | 3, rules: Pick<TrustRulesValues, 'penaltyStep1Paise' | 'penaltyStep2Paise'>): LadderPlan {
  if (step === 1) return { step, kind: 'warning', deductionPaise: rules.penaltyStep1Paise };
  if (step === 2) return { step, kind: 'suspension', deductionPaise: rules.penaltyStep2Paise };
  return { step, kind: 'deactivation', deductionPaise: 0 };
}

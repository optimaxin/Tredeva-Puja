import type { BookingStatus } from '../../db/schema/bookings.js';
import { minutesBetween } from './ist.js';
import type { RefundPolicyData } from './pricing/config.js';
import { mulBps } from './pricing/price-quote.js';

/**
 * What a cancellation refunds under the refund policy (docs/PHASE5_CONTRACT.md, "Cancellation and refund rules").
 * Pure. 5a only PREVIEWS it (and queues it in the outbox); executing refunds is slice 5c.
 */
export type RefundRule =
  'none' | 'before_assignment' | 'after_assignment' | 'after_dispatch' | 'after_start';

export interface RefundPreview {
  /** What would be refunded, in paise (never more than captured minus already refunded). */
  amountPaise: number;
  percentBps: number;
  rule: RefundRule;
  capturedPaise: number;
  alreadyRefundedPaise: number;
  /** Above the policy threshold: the refund waits for an admin with bookings.refund. */
  requiresApproval: boolean;
  policyVersion: number;
}

export interface RefundInput {
  status: BookingStatus;
  scheduledFor: Date;
  now: Date;
  capturedPaise: number;
  refundedPaise: number;
}

const START_AND_LATER: readonly BookingStatus[] = ['in_progress', 'completed', 'reviewed'];
const AFTER_DISPATCH: readonly BookingStatus[] = ['pandit_en_route', 'pandit_arrived'];

export function ruleFor(
  input: Pick<RefundInput, 'status' | 'scheduledFor' | 'now'>,
  policy: RefundPolicyData,
): RefundRule {
  const { status } = input;
  if (START_AND_LATER.includes(status)) return 'after_start';
  if (AFTER_DISPATCH.includes(status)) return 'after_dispatch';
  if (status === 'confirmed') return 'before_assignment';
  if (status === 'pandit_assigned') {
    const hoursBefore = minutesBetween(input.now, input.scheduledFor) / 60;
    return hoursBefore > policy.freeCancelHoursBefore ? 'before_assignment' : 'after_assignment';
  }
  return 'none';
}

const BPS_OF: Record<Exclude<RefundRule, 'none'>, keyof RefundPolicyData> = {
  before_assignment: 'beforeAssignmentBps',
  after_assignment: 'afterAssignmentBps',
  after_dispatch: 'afterDispatchBps',
  after_start: 'afterStartBps',
};

export function computeRefund(
  input: RefundInput,
  policy: RefundPolicyData,
  policyVersion: number,
): RefundPreview {
  const rule = ruleFor(input, policy);
  const percentBps = rule === 'none' ? 0 : policy[BPS_OF[rule]];
  const remaining = Math.max(input.capturedPaise - input.refundedPaise, 0);
  const amountPaise = Math.min(mulBps(input.capturedPaise, percentBps), remaining);
  return {
    amountPaise,
    percentBps,
    rule,
    capturedPaise: input.capturedPaise,
    alreadyRefundedPaise: input.refundedPaise,
    requiresApproval: amountPaise > policy.adminApprovalAbovePaise,
    policyVersion,
  };
}

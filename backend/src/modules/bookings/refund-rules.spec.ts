import type { BookingStatus } from '../../db/schema/bookings.js';
import { placeholderRefundPolicyData } from './testing/fixtures.js';
import { computeRefund, ruleFor } from './refund-rules.js';

const policy = placeholderRefundPolicyData(); // 100 % / 75 % / 25 % / 0 %, free > 24 h, approval above 5000.00
const now = new Date('2026-12-01T00:00:00Z');
const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000);
const run = (status: BookingStatus, hours: number, captured = 100_000, refunded = 0) =>
  computeRefund(
    { status, scheduledFor: inHours(hours), now, capturedPaise: captured, refundedPaise: refunded },
    policy,
    7,
  );

describe('refund matrix (policy x timing)', () => {
  it.each([
    ['payment_pending', 72, 'none', 0, 0],
    ['confirmed', 72, 'before_assignment', 10_000, 100_000],
    ['confirmed', 2, 'before_assignment', 10_000, 100_000],
    ['pandit_assigned', 72, 'before_assignment', 10_000, 100_000],
    ['pandit_assigned', 24.01, 'before_assignment', 10_000, 100_000],
    ['pandit_assigned', 24, 'after_assignment', 7_500, 75_000],
    ['pandit_assigned', 3, 'after_assignment', 7_500, 75_000],
    ['pandit_en_route', 1, 'after_dispatch', 2_500, 25_000],
    ['pandit_arrived', 0, 'after_dispatch', 2_500, 25_000],
    ['in_progress', -1, 'after_start', 0, 0],
    ['completed', -5, 'after_start', 0, 0],
    ['reviewed', -9, 'after_start', 0, 0],
    ['cancelled', 10, 'none', 0, 0],
    ['failed', 10, 'none', 0, 0],
  ] as const)('%s, %s h before the slot -> %s', (status, hours, rule, bps, amount) => {
    const r = run(status, hours);
    expect(r).toMatchObject({ rule, percentBps: bps, amountPaise: amount, policyVersion: 7 });
    expect(ruleFor({ status, scheduledFor: inHours(hours), now }, policy)).toBe(rule);
  });

  it('refunds nothing when nothing was captured', () => {
    expect(run('confirmed', 72, 0)).toMatchObject({ rule: 'before_assignment', amountPaise: 0 });
  });

  it('never exceeds captured minus already refunded', () => {
    expect(run('confirmed', 72, 100_000, 30_000).amountPaise).toBe(70_000);
    expect(run('confirmed', 72, 100_000, 100_000).amountPaise).toBe(0);
    expect(run('confirmed', 72, 100_000, 120_000).amountPaise).toBe(0);
  });

  it('rounds the percentage half-up once', () => {
    // 75 % of 101 paise = 75.75 -> 76
    expect(run('pandit_assigned', 3, 101).amountPaise).toBe(76);
  });

  it('flags refunds above the approval threshold (strictly above)', () => {
    expect(run('confirmed', 72, 500_000).requiresApproval).toBe(false);
    expect(run('confirmed', 72, 500_001).requiresApproval).toBe(true);
    expect(run('pandit_assigned', 3, 600_000).requiresApproval).toBe(false); // 75 % = 450000
    expect(run('pandit_assigned', 3, 700_000).requiresApproval).toBe(true); // 525000
  });
});

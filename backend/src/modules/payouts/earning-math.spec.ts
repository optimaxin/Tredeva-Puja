import {
  computeEarningPaise,
  isoWeekKey,
  isWeeklyBatchWindow,
  nextBatchAt,
  nextPayoutStatus,
  payableAtFor,
  payoutIdempotencyKey,
  planBatch,
  validateConfigData,
  type PlanPanditInput,
} from './earning-math.js';
import { assertBalanced, payoutGroup, payoutReversalGroup, releaseGroup } from './ledger.js';

describe('computeEarningPaise (golden, half-up, once)', () => {
  it.each([
    // taxable, bps, expected
    [100_000, 7500, 75_000], // Rs 1,000 taxable -> Rs 750
    [10_001, 7500, 7501], // 7500.75 -> 7501
    [10_002, 7500, 7502], // 7501.5 -> 7502 (half-up)
    [3, 5000, 2], // 1.5 -> 2
    [1, 5000, 1], // 0.5 -> 1
    [1, 4999, 0], // 0.4999 -> 0
    [0, 7500, 0],
    [123_457, 3333, 41_148], // 41148.2 -> 41148
    [999_999_99, 10_000, 99_999_999],
    [250_000, 0, 0],
  ])('taxable %d at %d bps = %d', (taxable, bps, expected) => {
    expect(computeEarningPaise(Math.round(taxable), bps)).toBe(expected);
  });

  it('rejects non-integer or out-of-range input', () => {
    expect(() => computeEarningPaise(10.5, 7500)).toThrow();
    expect(() => computeEarningPaise(-1, 7500)).toThrow();
    expect(() => computeEarningPaise(100, 10_001)).toThrow();
  });

  it('hold: payable_at = completed_at + hold_hours', () => {
    const done = new Date('2026-12-01T10:00:00Z');
    expect(payableAtFor(done, 48).toISOString()).toBe('2026-12-03T10:00:00.000Z');
    expect(payableAtFor(done, 0).toISOString()).toBe(done.toISOString());
  });

  it('validates config', () => {
    expect(
      validateConfigData({
        panditShareBps: 7500,
        holdHours: 48,
        minPayoutPaise: 10_000,
        bonus: null,
      }),
    ).toBeNull();
    expect(
      validateConfigData({ panditShareBps: 10_001, holdHours: 48, minPayoutPaise: 1, bonus: null }),
    ).not.toBeNull();
    expect(
      validateConfigData({ panditShareBps: 1, holdHours: -1, minPayoutPaise: 1, bonus: null }),
    ).not.toBeNull();
  });
});

const T = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const pandit = (over: Partial<PlanPanditInput> & { panditId: string }): PlanPanditInput => ({
  earnings: [],
  deductions: [],
  hasVerifiedBank: true,
  ...over,
});

describe('planBatch (golden)', () => {
  const MIN = 10_000;

  it('pays net = payable - deductions, oldest deduction first, with partial application', () => {
    const lines = planBatch(
      [
        pandit({
          panditId: 'p1',
          earnings: [
            { id: 'e2', amountPaise: 30_000 },
            { id: 'e1', amountPaise: 20_000 },
          ],
          deductions: [
            { id: 'd-new', remainingPaise: 15_000, createdAt: T(5) },
            { id: 'd-old', remainingPaise: 12_000, createdAt: T(1) },
          ],
        }),
      ],
      MIN,
    );
    expect(lines).toEqual([
      {
        panditId: 'p1',
        earningIds: ['e1', 'e2'],
        grossPaise: 50_000,
        deductedPaise: 27_000,
        netPaise: 23_000,
        applications: [
          { deductionId: 'd-old', amountPaise: 12_000 },
          { deductionId: 'd-new', amountPaise: 15_000 },
        ],
      },
    ]);
  });

  it('carries forward a net below the minimum, and excludes a pandit without a verified bank', () => {
    const lines = planBatch(
      [
        pandit({ panditId: 'small', earnings: [{ id: 'a', amountPaise: 9_999 }] }),
        pandit({
          panditId: 'nobank',
          earnings: [{ id: 'b', amountPaise: 50_000 }],
          hasVerifiedBank: false,
        }),
        pandit({ panditId: 'edge', earnings: [{ id: 'c', amountPaise: 10_000 }] }),
      ],
      MIN,
    );
    expect(lines.map((l) => l.panditId)).toEqual(['edge']);
  });

  it('minimum applies to the NET: deductions can push a big gross under it (carried forward untouched)', () => {
    const lines = planBatch(
      [
        pandit({
          panditId: 'p',
          earnings: [{ id: 'a', amountPaise: 20_000 }],
          deductions: [{ id: 'd', remainingPaise: 15_000, createdAt: T(0) }],
        }),
      ],
      MIN,
    );
    expect(lines).toEqual([]);
  });

  it('deductions larger than payable: net 0 settlement-only line, remainder stays open (no bank needed)', () => {
    const lines = planBatch(
      [
        pandit({
          panditId: 'p',
          hasVerifiedBank: false,
          earnings: [{ id: 'a', amountPaise: 8_000 }],
          deductions: [
            { id: 'd1', remainingPaise: 5_000, createdAt: T(0) },
            { id: 'd2', remainingPaise: 200_000, createdAt: T(1) },
          ],
        }),
      ],
      MIN,
    );
    expect(lines).toEqual([
      {
        panditId: 'p',
        earningIds: ['a'],
        grossPaise: 8_000,
        deductedPaise: 8_000,
        netPaise: 0,
        applications: [
          { deductionId: 'd1', amountPaise: 5_000 },
          { deductionId: 'd2', amountPaise: 3_000 },
        ],
      },
    ]);
  });

  it('never applies more than the gross and ignores fully recovered deductions', () => {
    const [l] = planBatch(
      [
        pandit({
          panditId: 'p',
          earnings: [{ id: 'a', amountPaise: 100_000 }],
          deductions: [{ id: 'z', remainingPaise: 0, createdAt: T(0) }],
        }),
      ],
      MIN,
    );
    expect(l!.deductedPaise).toBe(0);
    expect(l!.netPaise).toBe(100_000);
  });

  it('conserves money: gross = net + deducted for every line', () => {
    const lines = planBatch(
      [
        pandit({
          panditId: 'a',
          earnings: [{ id: '1', amountPaise: 77_777 }],
          deductions: [{ id: 'x', remainingPaise: 1_234, createdAt: T(0) }],
        }),
        pandit({
          panditId: 'b',
          earnings: [{ id: '2', amountPaise: 5 }],
          deductions: [{ id: 'y', remainingPaise: 9, createdAt: T(0) }],
        }),
      ],
      MIN,
    );
    for (const l of lines) {
      expect(l.grossPaise).toBe(l.netPaise + l.deductedPaise);
      expect(l.applications.reduce((s, a) => s + a.amountPaise, 0)).toBe(l.deductedPaise);
    }
  });
});

describe('IST schedule', () => {
  it('Monday >= 10:00 IST only', () => {
    // 2026-12-07 is a Monday. 10:00 IST = 04:30Z.
    expect(isWeeklyBatchWindow(new Date('2026-12-07T04:29:00Z'))).toBe(false);
    expect(isWeeklyBatchWindow(new Date('2026-12-07T04:30:00Z'))).toBe(true);
    expect(isWeeklyBatchWindow(new Date('2026-12-07T18:00:00Z'))).toBe(true); // 23:30 IST Monday
    expect(isWeeklyBatchWindow(new Date('2026-12-07T18:30:00Z'))).toBe(false); // 00:00 IST Tuesday
    expect(isWeeklyBatchWindow(new Date('2026-12-08T05:00:00Z'))).toBe(false);
  });

  it('ISO week key uses the IST date', () => {
    expect(isoWeekKey(new Date('2026-12-07T04:30:00Z'))).toBe('2026-W50');
    // Sunday 23:00Z is already Monday in IST -> next week
    expect(isoWeekKey(new Date('2026-12-06T20:00:00Z'))).toBe('2026-W50');
    expect(isoWeekKey(new Date('2026-12-06T10:00:00Z'))).toBe('2026-W49');
    expect(isoWeekKey(new Date('2027-01-03T10:00:00Z'))).toBe('2026-W53');
    expect(isoWeekKey(new Date('2027-01-04T10:00:00Z'))).toBe('2027-W01');
  });

  it('next batch is the upcoming Monday 10:00 IST', () => {
    expect(nextBatchAt(new Date('2026-12-07T04:00:00Z')).toISOString()).toBe(
      '2026-12-07T04:30:00.000Z',
    );
    expect(nextBatchAt(new Date('2026-12-07T04:30:00Z')).toISOString()).toBe(
      '2026-12-14T04:30:00.000Z',
    );
    expect(nextBatchAt(new Date('2026-12-10T12:00:00Z')).toISOString()).toBe(
      '2026-12-14T04:30:00.000Z',
    );
  });
});

describe('payout status machine and idempotency key', () => {
  it('moves forward only, failed and reversed are final, processed can only reverse', () => {
    expect(nextPayoutStatus('sending', 'queued')).toBe('queued');
    expect(nextPayoutStatus('queued', 'processing')).toBe('processing');
    expect(nextPayoutStatus('processing', 'queued')).toBeNull(); // stale event
    expect(nextPayoutStatus('processing', 'processed')).toBe('processed');
    expect(nextPayoutStatus('sending', 'processed')).toBe('processed'); // webhook beat the response
    expect(nextPayoutStatus('processed', 'processing')).toBeNull();
    expect(nextPayoutStatus('processed', 'failed')).toBeNull();
    expect(nextPayoutStatus('processed', 'reversed')).toBe('reversed');
    expect(nextPayoutStatus('failed', 'processed')).toBeNull();
    expect(nextPayoutStatus('reversed', 'processed')).toBeNull();
    expect(nextPayoutStatus('cancelled', 'processed')).toBeNull();
    expect(nextPayoutStatus('processing', 'failed')).toBe('failed');
  });

  it('idempotency key is the payout id, then id-rN after an admin retry', () => {
    expect(payoutIdempotencyKey('abc', 0)).toBe('abc');
    expect(payoutIdempotencyKey('abc', 2)).toBe('abc-r2');
  });
});

describe('ledger groups', () => {
  const e = { id: 'e1', panditId: 'p1', amountPaise: 75_000 };
  it('release, payout (with deductions) and reversal all balance', () => {
    expect(() => assertBalanced(releaseGroup(e))).not.toThrow();
    const p = {
      id: 'po',
      panditId: 'p1',
      grossPaise: 50_000,
      deductedPaise: 27_000,
      netPaise: 23_000,
    };
    const g = payoutGroup(p);
    expect(g.reduce((s, l) => s + l.debitPaise - l.creditPaise, 0)).toBe(0);
    expect(g.map((l) => l.account)).toEqual([
      'pandit_payable:p1',
      'pandit_paid:p1',
      'deductions_recovered',
    ]);
    const r = payoutReversalGroup(p);
    // net effect of payout + reversal is zero on every account
    const net = new Map<string, number>();
    for (const l of [...g, ...r])
      net.set(l.account, (net.get(l.account) ?? 0) + l.debitPaise - l.creditPaise);
    expect([...net.values()].every((v) => v === 0)).toBe(true);
  });

  it('rejects an unbalanced or two-sided line', () => {
    expect(() =>
      assertBalanced([
        { account: 'a', debitPaise: 5, creditPaise: 0, refType: 'x', refId: 'y' },
        { account: 'b', debitPaise: 0, creditPaise: 4, refType: 'x', refId: 'y' },
      ]),
    ).toThrow(/balance/);
    expect(() =>
      assertBalanced([
        { account: 'a', debitPaise: 5, creditPaise: 5, refType: 'x', refId: 'y' },
        { account: 'b', debitPaise: 0, creditPaise: 0, refType: 'x', refId: 'y' },
      ]),
    ).toThrow();
  });
});

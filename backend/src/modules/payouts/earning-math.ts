import type { PayoutConfigData, PayoutStatus } from './constants.js';

/** Half-up rounding of `taxable * bps / 10000`, once, in integers. */
export function computeEarningPaise(taxablePaise: number, shareBps: number): number {
  if (!Number.isInteger(taxablePaise) || taxablePaise < 0) throw new Error('taxablePaise');
  if (!Number.isInteger(shareBps) || shareBps < 0 || shareBps > 10_000) throw new Error('shareBps');
  return Math.floor((taxablePaise * shareBps + 5000) / 10_000);
}

export const payableAtFor = (completedAt: Date, holdHours: number): Date =>
  new Date(completedAt.getTime() + holdHours * 3_600_000);

export function validateConfigData(d: PayoutConfigData): string | null {
  if (!Number.isInteger(d.panditShareBps) || d.panditShareBps < 0 || d.panditShareBps > 10_000)
    return 'panditShareBps must be an integer 0..10000';
  if (!Number.isInteger(d.holdHours) || d.holdHours < 0 || d.holdHours > 24 * 30)
    return 'holdHours must be an integer 0..720';
  if (!Number.isInteger(d.minPayoutPaise) || d.minPayoutPaise < 0 || d.minPayoutPaise > 100_000_000)
    return 'minPayoutPaise must be an integer 0..100000000';
  return null;
}

// --------------------------------------------------------------------------- batch planning
export interface PlanPanditInput {
  panditId: string;
  /** Payable earnings (any order). */
  earnings: { id: string; amountPaise: number }[];
  /** Open deductions with what is still unrecovered. */
  deductions: { id: string; remainingPaise: number; createdAt: Date }[];
  hasVerifiedBank: boolean;
}

export interface PlanLine {
  panditId: string;
  earningIds: string[];
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
  applications: { deductionId: string; amountPaise: number }[];
}

/**
 * Pure batch planning (money: conservative).
 *  - gross = sum of payable earnings; deductions are applied oldest first (ties by id) up to gross;
 *  - net = gross - applied;
 *  - a pandit is included when net >= minPayoutPaise AND has a verified bank account (and net > 0),
 *    or when deductions swallow the whole gross (net 0, gross > 0): a settlement-only line that recovers the deductions
 *    from the earnings without any provider call. Anything else carries forward untouched.
 */
export function planBatch(pandits: PlanPanditInput[], minPayoutPaise: number): PlanLine[] {
  const lines: PlanLine[] = [];
  for (const p of [...pandits].sort((a, b) => a.panditId.localeCompare(b.panditId))) {
    const gross = p.earnings.reduce((s, e) => s + e.amountPaise, 0);
    if (gross <= 0) continue;
    let budget = gross;
    const applications: PlanLine['applications'] = [];
    const ordered = [...p.deductions].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
    );
    for (const d of ordered) {
      if (budget <= 0) break;
      if (d.remainingPaise <= 0) continue;
      const take = Math.min(budget, d.remainingPaise);
      applications.push({ deductionId: d.id, amountPaise: take });
      budget -= take;
    }
    const deducted = gross - budget;
    const net = gross - deducted;
    const settlementOnly = net === 0;
    const payable = net > 0 && net >= minPayoutPaise && p.hasVerifiedBank;
    if (!payable && !settlementOnly) continue;
    lines.push({
      panditId: p.panditId,
      earningIds: p.earnings.map((e) => e.id).sort(),
      grossPaise: gross,
      deductedPaise: deducted,
      netPaise: net,
      applications,
    });
  }
  return lines;
}

// --------------------------------------------------------------------------- IST schedule
const IST_MS = 19_800_000;

/** IST wall-clock parts of an instant. */
export function istParts(at: Date): { y: number; m: number; d: number; dow: number; hour: number } {
  const t = new Date(at.getTime() + IST_MS);
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth() + 1,
    d: t.getUTCDate(),
    dow: t.getUTCDay(),
    hour: t.getUTCHours(),
  };
}

/** `YYYY-Www`: the ISO week of the IST date. */
export function isoWeekKey(at: Date): string {
  const p = istParts(at);
  const date = new Date(Date.UTC(p.y, p.m - 1, p.d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** The weekly job acts only on an IST Monday at or after 10:00. */
export function isWeeklyBatchWindow(at: Date): boolean {
  const p = istParts(at);
  return p.dow === 1 && p.hour >= 10;
}

/** The next Monday 10:00 IST strictly after `at`... or this Monday 10:00 if it has not passed yet. */
export function nextBatchAt(at: Date): Date {
  const p = istParts(at);
  const todayStartUtc = Date.UTC(p.y, p.m - 1, p.d) - IST_MS; // 00:00 IST today
  const daysToMonday = (1 - p.dow + 7) % 7;
  let candidate = todayStartUtc + daysToMonday * 86_400_000 + 10 * 3_600_000;
  if (candidate <= at.getTime()) candidate += 7 * 86_400_000;
  return new Date(candidate);
}

/** Idempotency key at the provider: the payout id, and `<id>-r<n>` for the n-th admin retry after a definitive failure. */
export const payoutIdempotencyKey = (payoutId: string, keySeq: number): string =>
  keySeq === 0 ? payoutId : `${payoutId}-r${keySeq}`;

// --------------------------------------------------------------------------- payout status machine
const RANK: Partial<Record<PayoutStatus, number>> = {
  scheduled: 0,
  sending: 1,
  queued: 2,
  processing: 3,
  processed: 4,
};

/**
 * Applies a provider-reported status to our current one. Webhooks are redelivered and arrive out of order, so this is
 * monotonic: forward only; `failed` is final (never revived by a late event); `processed` can only become `reversed`;
 * `reversed` is final; `cancelled` never changes. Returns null for "no change".
 */
export function nextPayoutStatus(
  current: PayoutStatus,
  incoming: 'queued' | 'processing' | 'processed' | 'failed' | 'reversed',
): PayoutStatus | null {
  if (current === 'cancelled' || current === 'reversed' || current === 'failed') return null;
  if (current === 'processed') return incoming === 'reversed' ? 'reversed' : null;
  if (incoming === 'failed' || incoming === 'reversed') {
    // `reversed` before `processed` is the provider's own order; treat it as a bounce.
    return incoming;
  }
  const cur = RANK[current] ?? 0;
  const inc = RANK[incoming] ?? 0;
  return inc > cur ? incoming : null;
}

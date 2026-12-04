/** One line of a double-entry group. Exactly one of debit / credit is positive. */
export interface LedgerLine {
  account: string;
  debitPaise: number;
  creditPaise: number;
  refType: string;
  refId: string;
}

export const ACCOUNT = {
  platformRevenue: 'platform_revenue',
  deductionsRecovered: 'deductions_recovered',
  payable: (panditId: string) => `pandit_payable:${panditId}`,
  paid: (panditId: string) => `pandit_paid:${panditId}`,
} as const;

/** "pandit_payable:<id>" -> "pandit_payable". */
export const accountKind = (account: string): string => account.split(':')[0] ?? account;

/** Throws unless every line has exactly one positive side and the group sums to zero. */
export function assertBalanced(lines: LedgerLine[]): void {
  if (lines.length < 2) throw new Error('a ledger group needs at least two lines');
  let sum = 0;
  for (const l of lines) {
    const d = l.debitPaise;
    const c = l.creditPaise;
    if (!Number.isInteger(d) || !Number.isInteger(c) || d < 0 || c < 0 || d > 0 === c > 0) {
      throw new Error(`ledger line must have exactly one positive side (${l.account})`);
    }
    sum += d - c;
  }
  if (sum !== 0) throw new Error('ledger group does not balance');
}

const dr = (account: string, amount: number, refType: string, refId: string): LedgerLine => ({
  account,
  debitPaise: amount,
  creditPaise: 0,
  refType,
  refId,
});
const cr = (account: string, amount: number, refType: string, refId: string): LedgerLine => ({
  account,
  debitPaise: 0,
  creditPaise: amount,
  refType,
  refId,
});

/** Hold released: the platform owes the pandit. */
export function releaseGroup(e: {
  id: string;
  panditId: string;
  amountPaise: number;
}): LedgerLine[] {
  const g = [
    dr(ACCOUNT.platformRevenue, e.amountPaise, 'earning', e.id),
    cr(ACCOUNT.payable(e.panditId), e.amountPaise, 'earning', e.id),
  ];
  assertBalanced(g);
  return g;
}

/** A released earning is cancelled (booking refunded before payout): reverses `releaseGroup`. */
export function cancelReleasedGroup(e: {
  id: string;
  panditId: string;
  amountPaise: number;
}): LedgerLine[] {
  const g = [
    dr(ACCOUNT.payable(e.panditId), e.amountPaise, 'earning_cancel', e.id),
    cr(ACCOUNT.platformRevenue, e.amountPaise, 'earning_cancel', e.id),
  ];
  assertBalanced(g);
  return g;
}

/** A payout settled: payable cleared by the gross; net left the bank, the rest was recovered from deductions. */
export function payoutGroup(p: {
  id: string;
  panditId: string;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
}): LedgerLine[] {
  const g = [dr(ACCOUNT.payable(p.panditId), p.grossPaise, 'payout', p.id)];
  if (p.netPaise > 0) g.push(cr(ACCOUNT.paid(p.panditId), p.netPaise, 'payout', p.id));
  if (p.deductedPaise > 0) g.push(cr(ACCOUNT.deductionsRecovered, p.deductedPaise, 'payout', p.id));
  assertBalanced(g);
  return g;
}

/** A settled payout came back (provider `reversed`): reverses `payoutGroup`. */
export function payoutReversalGroup(p: {
  id: string;
  panditId: string;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
}): LedgerLine[] {
  const g = [cr(ACCOUNT.payable(p.panditId), p.grossPaise, 'payout_reversal', p.id)];
  if (p.netPaise > 0) g.push(dr(ACCOUNT.paid(p.panditId), p.netPaise, 'payout_reversal', p.id));
  if (p.deductedPaise > 0)
    g.push(dr(ACCOUNT.deductionsRecovered, p.deductedPaise, 'payout_reversal', p.id));
  assertBalanced(g);
  return g;
}

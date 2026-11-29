import type { TransferStatus } from '../../db/schema/temples.js';

/** One captured payment of a temple, normalised from either product (chadawa or temple puja). Internal. */
export interface SettlementRow {
  kind: 'chadawa' | 'temple_puja';
  reference: string;
  /** chadawa: paid | refunded. temple puja: confirmed | refunded | expired | cancelled (a payment whose seat was lost). */
  status: string;
  capturedAt: Date;
  /** What the customer paid (chadawa total, puja price). */
  grossPaise: number;
  /** chadawa only: the offering inside the gross. */
  offeringPaise: number;
  /** The convenience fee kept by Trideva (chadawa) or the commission (temple puja). */
  retainedPaise: number;
  /** chadawa only: the GST inside the fee. */
  feeGstPaise: number;
  transferPaise: number;
  transferStatus: TransferStatus;
  /** What was taken back from the temple (transfer reversal). */
  reversedPaise: number;
}

export interface SettlementLine {
  kind: 'chadawa' | 'temple_puja';
  reference: string;
  at: string;
  grossPaise: number;
  retainedPaise: number;
  transferredPaise: number;
  refundedPaise: number;
  transferStatus: TransferStatus;
  /** chadawa lines only: the GST inside the fee. */
  feeGstPaise?: number;
}

export interface SettlementTotals {
  chadawaCount: number;
  offeringsCapturedPaise: number;
  transferredPaise: number;
  refundedPaise: number;
  feesKeptPaise: number;
  /** Added after the first contract: the GST inside `feesKeptPaise` (chadawa only; temple puja has no GST column). */
  feeGstPaise: number;
  pujaGrossPaise: number;
  commissionPaise: number;
  netTransferredPaise: number;
}

/** Money that LEFT Trideva for the temple (and may have come back): processed or later reversed. Failed / pending: nothing. */
const sent = (r: SettlementRow): number =>
  r.transferStatus === 'processed' || r.transferStatus === 'reversed' ? r.transferPaise : 0;

export function toSettlementLine(r: SettlementRow): SettlementLine {
  return {
    kind: r.kind,
    reference: r.reference,
    at: r.capturedAt.toISOString(),
    grossPaise: r.grossPaise,
    retainedPaise: r.retainedPaise,
    transferredPaise: sent(r),
    refundedPaise: r.reversedPaise,
    transferStatus: r.transferStatus,
    ...(r.kind === 'chadawa' ? { feeGstPaise: r.feeGstPaise } : {}),
  };
}

/**
 * The settlement totals, from the transaction rows ONLY (never from the provider). Definitions:
 *
 * - "captured" amounts (`offeringsCapturedPaise`, `pujaGrossPaise`) include payments that were refunded later;
 * - "kept" amounts (`feesKeptPaise`, `feeGstPaise`, `commissionPaise`) count only rows that were NOT refunded (a refund gives
 *   the fee / commission back to the customer);
 * - `transferredPaise` is what was sent to the temple (both products), `refundedPaise` what was taken back by a transfer
 *   reversal, `netTransferredPaise` = transferred - refunded = what the temple actually holds from Trideva.
 * Integer paise throughout.
 */
export function computeSettlementTotals(rows: readonly SettlementRow[]): SettlementTotals {
  const t: SettlementTotals = {
    chadawaCount: 0,
    offeringsCapturedPaise: 0,
    transferredPaise: 0,
    refundedPaise: 0,
    feesKeptPaise: 0,
    feeGstPaise: 0,
    pujaGrossPaise: 0,
    commissionPaise: 0,
    netTransferredPaise: 0,
  };
  for (const r of rows) {
    t.transferredPaise += sent(r);
    t.refundedPaise += r.reversedPaise;
    if (r.kind === 'chadawa') {
      t.chadawaCount += 1;
      t.offeringsCapturedPaise += r.offeringPaise;
      if (r.status === 'paid') {
        t.feesKeptPaise += r.retainedPaise;
        t.feeGstPaise += r.feeGstPaise;
      }
    } else {
      t.pujaGrossPaise += r.grossPaise;
      if (r.status === 'confirmed') t.commissionPaise += r.retainedPaise;
    }
  }
  t.netTransferredPaise = t.transferredPaise - t.refundedPaise;
  return t;
}

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
export const MAX_SETTLEMENT_DAYS = 92;

/** `YYYY-MM-DD` as UTC midnight, or null when it is not a real calendar date. */
function utcDay(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms;
}

/**
 * An inclusive IST date range -> the half-open UTC instants `[start, end)`. `null` when a date is not real, `to` is before
 * `from`, or the range is longer than 92 days.
 */
export function istRange(
  from: string,
  to: string,
): { start: Date; end: Date; days: number } | null {
  const a = utcDay(from);
  const b = utcDay(to);
  if (a === null || b === null || b < a) return null;
  const days = (b - a) / DAY_MS + 1;
  if (days > MAX_SETTLEMENT_DAYS) return null;
  return {
    start: new Date(a - IST_OFFSET_MS),
    end: new Date(b + DAY_MS - IST_OFFSET_MS),
    days,
  };
}

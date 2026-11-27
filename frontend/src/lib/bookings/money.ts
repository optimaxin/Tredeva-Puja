/**
 * Money display. Amounts are integer paise everywhere (docs/PHASE5_CONTRACT.md decision 1);
 * this is the only place they become text. Indian digit grouping (1,23,456), whole rupees
 * unless the amount has paise. Latin digits in both languages (Hindi digits are not required).
 */

/** "12345678" -> "1,23,45,678". Takes a non-negative integer string. */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** "₹2,499", "₹2,499.50", "₹1,23,456", "-₹500". Non-integers are rounded to whole paise. */
export function formatMoney(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const fraction = rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${groupIndian(String(rupees))}${fraction}`;
}

/** Basis points as a percent: 10000 -> "100%", 1850 -> "18.5%". */
export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(2))}%`;
}

/** Backend cap of a manual refund (`manualRefundBodySchema`), in paise. */
export const MAX_MANUAL_REFUND_PAISE = 100_000_000;

/**
 * Rupees typed by an admin ("500", "499.50", "1,200") to integer paise, or null when it is not a
 * positive amount with at most two decimals, or is above `maxPaise`. No floating point maths.
 */
export function parseRupeesToPaise(
  text: string,
  maxPaise: number = MAX_MANUAL_REFUND_PAISE,
): number | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return paise >= 1 && paise <= maxPaise ? paise : null;
}

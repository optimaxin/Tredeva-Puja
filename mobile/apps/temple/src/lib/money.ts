/** Indian digit grouping without Intl (Hermes Intl coverage varies): "1234567" -> "12,34,567". */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** Integer paise as rupees with Indian grouping: 150000 -> "₹1,500", 25150 -> "₹251.50". */
export function formatMoney(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const fraction = rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${groupIndian(String(rupees))}${fraction}`;
}

/** Whole number with Indian grouping (en-IN). */
export const formatCount = (n: number): string => {
  const safe = Number.isFinite(n) ? Math.round(n) : 0;
  return `${safe < 0 ? "-" : ""}${groupIndian(String(Math.abs(safe)))}`;
};

/** Basis points as a percent: 10000 -> "100%", 1850 -> "18.5%". */
export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(2))}%`;
}

/** Backend cap for a request amount is 1_000_000_000 paise; the web form caps at the manual refund limit (100_000_000). */
export const MAX_AMOUNT_PAISE = 100_000_000;

/**
 * Rupees typed by a person ("500", "499.50", "1,200") to integer paise, or null when it is not a positive amount
 * with at most two decimals, or is above `maxPaise`. No floating point maths.
 */
export function parseRupeesToPaise(text: string, maxPaise: number = MAX_AMOUNT_PAISE): number | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return paise >= 1 && paise <= maxPaise ? paise : null;
}

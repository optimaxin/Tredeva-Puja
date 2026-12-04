/** Input parsing shared by the Phase 9 admin forms. All money is integer paise; no floating point maths. */

/** "0", "500", "499.50", "1,200" to paise (zero allowed), or null when invalid or above `maxPaise`. */
export function parseRupeesAllowZero(text: string, maxPaise: number): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return paise <= maxPaise ? paise : null;
}

/** Paise to the text a rupee input shows: 49950 -> "499.5" would be wrong, so "499.50"; whole rupees stay whole. */
export function paiseToRupeeText(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, "0")}`;
}

/** "75", "62.5", "100" to basis points (0..10000), or null. */
export function parsePercentToBps(text: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bps <= 10_000 ? bps : null;
}

/** 7500 -> "75", 6250 -> "62.5". */
export function bpsToPercentText(bps: number): string {
  const whole = Math.floor(bps / 100);
  const rest = bps % 100;
  if (rest === 0) return String(whole);
  return `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}`;
}

/** A whole number in `[min, max]`, or null. */
export function parseIntIn(text: string, min: number, max: number): number | null {
  const v = text.trim();
  if (!/^-?\d{1,12}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

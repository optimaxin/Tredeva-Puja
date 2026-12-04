/**
 * Looks up `key` in a next-intl translator when it exists, else returns `fallback`. API enums can
 * grow after the UI ships, so an unknown value shows as-is instead of throwing.
 */
export function labelOr(t: unknown, key: string, fallback: string): string {
  const f = t as ((k: string) => string) & { has: (k: string) => boolean };
  return f.has(key) ? f(key) : fallback;
}

/** `"2024-05-01"` or ISO to an `<input type="date">` value is not needed; this builds today's IST date. */
export function todayIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

/** A non-negative whole number from an input, or null. */
export function parseCount(text: string, max = Number.MAX_SAFE_INTEGER): number | null {
  const v = text.trim();
  if (!/^\d{1,12}$/.test(v)) return null;
  const n = Number(v);
  return n <= max ? n : null;
}

/** A signed whole number ("-5", "12"), or null. */
export function parseSigned(text: string, max = 1_000_000): number | null {
  const v = text.trim();
  if (!/^-?\d{1,9}$/.test(v)) return null;
  const n = Number(v);
  return Math.abs(n) <= max ? n : null;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

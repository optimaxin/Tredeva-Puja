/** Catalog display rules ported from frontend/src/lib/catalog/format.ts (and library/{filters,format}.ts). */
import type { Difficulty, LibraryFilterState, VideoAccess } from "./library-filters";

/** "90 min" / "2 hr" / "1 hr 30 min", in the active language. */
export function formatDuration(minutes: number, locale: string): string {
  const hi = locale === "hi";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hr = hi ? "घंटे" : "hr";
  const min = hi ? "मिनट" : "min";
  const nf = new Intl.NumberFormat(hi ? "hi-IN" : "en-IN");
  if (h === 0) return `${nf.format(m)} ${min}`;
  if (m === 0) return `${nf.format(h)} ${hr}`;
  return `${nf.format(h)} ${hr} ${nf.format(m)} ${min}`;
}

/** Date range such as "12 Nov 2026" or "12 – 14 Nov 2026" (dates are YYYY-MM-DD, no time zone). */
export function formatDateRange(startsOn: string, endsOn: string, locale: string): string {
  const tag = locale === "hi" ? "hi-IN" : "en-IN";
  const parse = (d: string) => new Date(`${d}T00:00:00Z`);
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag, { timeZone: "UTC", ...opts }).format(parse(d));
  const full: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
  if (startsOn === endsOn) return fmt(startsOn, full);
  if (startsOn.slice(0, 7) === endsOn.slice(0, 7)) return `${fmt(startsOn, { day: "numeric" })} – ${fmt(endsOn, full)}`;
  return `${fmt(startsOn, { day: "numeric", month: "short" })} – ${fmt(endsOn, full)}`;
}

/** The mode used for the "from" duration on a card: offline first (the home visit). */
export function primaryMode<T extends { mode: string }>(modes: readonly T[]): T | null {
  return modes.find((m) => m.mode === "offline") ?? modes[0] ?? null;
}

/** Splits a long description into paragraphs on blank lines (the web does the same). */
export const paragraphs = (text: string | null | undefined): string[] =>
  (text ?? "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

/** Search is only sent from two characters (catalog MIN_CHARS). */
export const SEARCH_MIN_CHARS = 2;
export const SEARCH_DEBOUNCE_MS = 200;

/** Library "minutes" label value: whole minutes, at least 1. */
export const videoMinutes = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

export type { Difficulty, LibraryFilterState, VideoAccess };

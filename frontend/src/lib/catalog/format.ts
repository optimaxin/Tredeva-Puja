import { getLocaleConfig } from "@/i18n/locale-config";
import type { Locale } from "@/i18n/locales";
import type { ModeInfo, PujaSummary } from "./types";

/**
 * Picks the English or Hindi text (the DB only stores those two). The order comes from the
 * locale's `contentFallback` (locales.config.json): Hindi first for hi and mr, English first for
 * the other regional languages. Falls back to the other language when one is missing.
 */
export function pickText(
  en: string | null | undefined,
  hi: string | null | undefined,
  locale: Locale | string,
): string {
  for (const lang of getLocaleConfig(locale).contentFallback) {
    const v = (lang === "hi" ? hi : en)?.trim();
    if (v) return v;
  }
  return "";
}

export const pujaName = (
  p: { nameEn: string; nameHi: string },
  locale: Locale | string,
) => pickText(p.nameEn, p.nameHi, locale);

export const pujaShort = (p: PujaSummary, locale: Locale | string) =>
  pickText(p.shortDescriptionEn, p.shortDescriptionHi, locale);

/** "₹2,499" from paise. Whole rupees unless the amount has paise. */
export function formatPaise(paise: number, locale: Locale | string): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat(getLocaleConfig(locale).intl, {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

/** "90 min" / "2 hr" / "1 hr 30 min", in the active language. */
export function formatDuration(minutes: number, locale: Locale | string): string {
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

/** The mode used for the "from" duration on a card: offline first (the home visit). */
export function primaryMode(modes: readonly ModeInfo[]): ModeInfo | null {
  return modes.find((m) => m.mode === "offline") ?? modes[0] ?? null;
}

/** schema.org price: rupees as a plain decimal string ("2499" / "2499.50"). */
export function priceForSchema(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2);
}

/** Date range such as "12 Nov 2026" or "12 – 14 Nov 2026" (dates are YYYY-MM-DD, no time zone). */
export function formatDateRange(
  startsOn: string,
  endsOn: string,
  locale: Locale | string,
): string {
  const tag = locale === "hi" ? "hi-IN" : "en-IN";
  const parse = (d: string) => new Date(`${d}T00:00:00Z`);
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(tag, { timeZone: "UTC", ...opts }).format(parse(d));
  const full: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    year: "numeric",
  };
  if (startsOn === endsOn) return fmt(startsOn, full);
  const sameMonth = startsOn.slice(0, 7) === endsOn.slice(0, 7);
  if (sameMonth) {
    return `${fmt(startsOn, { day: "numeric" })} – ${fmt(endsOn, full)}`;
  }
  return `${fmt(startsOn, { day: "numeric", month: "short" })} – ${fmt(endsOn, full)}`;
}

/** Decorative scene for a card without a photo. Stable per slug, never random. */
const MOTIFS = ["kalash", "toran", "agni", "lotusSun", "linga", "navgraha"] as const;
export type Motif = (typeof MOTIFS)[number];
export function motifFor(slug: string): Motif {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return MOTIFS[h % MOTIFS.length]!;
}

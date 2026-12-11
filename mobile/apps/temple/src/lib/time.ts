/** IST (UTC+05:30, no DST) calendar maths without Intl: deterministic on every JS engine and trivially testable. */
export const IST_OFFSET_MS = 330 * 60_000;

/** The IST calendar day (`YYYY-MM-DD`) of an instant. */
export function istDateKey(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** `YYYY-MM-DDTHH:mm` IST wall clock -> ISO instant, or null when malformed. */
export function istLocalToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO instant -> `YYYY-MM-DDTHH:mm` IST wall clock. */
export function isoToIstLocal(iso: string): string {
  return new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16);
}

/** Whole days from `from` to `to` (YYYY-MM-DD), inclusive; null when either is not a date or from is after to. */
export function rangeDaysInclusive(from: string, to: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || a > b) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  hi: ["जन॰", "फ़र॰", "मार्च", "अप्रै॰", "मई", "जून", "जुला॰", "अग॰", "सित॰", "अक्टू॰", "नव॰", "दिस॰"],
} as const;
const DAYS = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hi: ["रवि", "सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि"],
} as const;

type Loc = "en" | "hi";
const lang = (l: string): Loc => (l === "hi" ? "hi" : "en");

function istParts(iso: string) {
  const d = new Date(new Date(iso).getTime() + IST_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth(),
    day: d.getUTCDate(),
    wd: d.getUTCDay(),
    h: d.getUTCHours(),
    min: d.getUTCMinutes(),
  };
}

/** "6:30 am" in IST. */
export function formatTimeIst(iso: string, locale: string): string {
  const p = istParts(iso);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  const suffix = p.h < 12 ? (lang(locale) === "hi" ? "पूर्वाह्न" : "am") : lang(locale) === "hi" ? "अपराह्न" : "pm";
  return `${h12}:${String(p.min).padStart(2, "0")} ${suffix}`;
}

/** "25 Nov 2026" in IST. */
export function formatDateIst(iso: string, locale: string): string {
  const p = istParts(iso);
  return `${p.day} ${MONTHS[lang(locale)][p.m]} ${p.y}`;
}

/** "Tue, 25 Nov 2026, 6:30 am" in IST. */
export function formatDateTimeIst(iso: string, locale: string): string {
  const p = istParts(iso);
  const l = lang(locale);
  return `${DAYS[l][p.wd]}, ${p.day} ${MONTHS[l][p.m]} ${p.y}, ${formatTimeIst(iso, locale)}`;
}

/** A `YYYY-MM-DD` day as "25 Nov 2026". */
export function formatDayKey(key: string, locale: string): string {
  return formatDateIst(`${key}T00:00:00+05:30`, locale);
}

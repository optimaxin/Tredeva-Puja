/**
 * Dates and times for booking. Slots are IST wall-clock (docs/PHASE5_CONTRACT.md "Slot
 * availability": the date is an IST calendar day), so formatting always uses Asia/Kolkata and
 * never the browser's own zone.
 */
export const IST = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60_000;

const tag = (locale: string) => (locale === "hi" ? "hi-IN" : "en-IN");

/** YYYY-MM-DD of an instant on the IST calendar. */
export function istDateKey(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The next `count` IST calendar days starting today, as YYYY-MM-DD. */
export function upcomingDates(now: Date, count: number): string[] {
  const start = new Date(`${istDateKey(now)}T00:00:00Z`).getTime();
  return Array.from({ length: count }, (_, i) =>
    new Date(start + i * 86_400_000).toISOString().slice(0, 10),
  );
}

/** "Tue, 25 Nov" for a YYYY-MM-DD key (no time zone shift). */
export function formatDateKey(
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
  },
): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: "UTC", ...options }).format(
    new Date(`${key}T00:00:00Z`),
  );
}

/** "6:30 am" in IST. */
export function formatTimeIst(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), {
    timeZone: IST,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

/** "Tue, 25 Nov 2026, 6:30 am" in IST. */
export function formatDateTimeIst(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), {
    timeZone: IST,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

/** Whole seconds until `iso` (never negative). */
export function secondsUntil(iso: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 1000));
}

/** "14:05" */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

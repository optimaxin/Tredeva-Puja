/** Slots are IST wall-clock; formatting always uses Asia/Kolkata, never the phone's zone. */
export const IST = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60_000;
const tag = (locale: string) => (locale === "hi" ? "hi-IN" : "en-IN");

export function istDateKey(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function upcomingDates(now: Date, count: number): string[] {
  const start = new Date(`${istDateKey(now)}T00:00:00Z`).getTime();
  return Array.from({ length: count }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
}

export function formatDateKey(key: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(
    new Date(`${key}T00:00:00Z`),
  );
}

export function formatTimeIst(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
}

export function formatDateTimeIst(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(tag(locale), {
    timeZone: IST, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(iso));
}

export function secondsUntil(iso: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 1000));
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

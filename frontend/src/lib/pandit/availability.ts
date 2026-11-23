import type { BlockedDate, WeeklyWindow } from "@/lib/api/pandit";
import { LIMITS } from "@/lib/pandit-constants";

/** Display order: Monday first. Values follow the contract (0 = Sunday). */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** 30-minute choices from 04:00 to 23:30. */
export const TIME_OPTIONS: string[] = Array.from({ length: 40 }, (_, i) => {
  const minutes = 4 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

export const toMinutes = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export type WeeklyProblem = "range" | "overlap" | "tooMany" | "granularity" | "invalid";

/** Problem for the whole schedule, or null. Mirrors the API rules. */
export function validateWeekly(
  windows: readonly WeeklyWindow[],
): { weekday: number; problem: WeeklyProblem } | null {
  for (const weekday of WEEKDAY_ORDER) {
    const day = windows
      .filter((w) => w.weekday === weekday)
      .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    if (day.length > LIMITS.windowsPerDay) return { weekday, problem: "tooMany" };
    for (const w of day) {
      if (!/^\d{2}:\d{2}$/.test(w.start) || !/^\d{2}:\d{2}$/.test(w.end)) {
        return { weekday, problem: "invalid" };
      }
      if (toMinutes(w.start) % 30 !== 0 || toMinutes(w.end) % 30 !== 0) {
        return { weekday, problem: "granularity" };
      }
      if (toMinutes(w.end) <= toMinutes(w.start)) return { weekday, problem: "range" };
    }
    for (let i = 1; i < day.length; i++) {
      if (toMinutes(day[i].start) < toMinutes(day[i - 1].end)) {
        return { weekday, problem: "overlap" };
      }
    }
  }
  return null;
}

export type BlockedProblem =
  "past" | "duplicate" | "tooMany" | "invalid" | "reasonTooLong";

/** Validates a blocked date list. `today` is a YYYY-MM-DD in IST. */
export function validateBlockedDates(
  dates: readonly BlockedDate[],
  today: string,
): BlockedProblem | null {
  if (dates.length > LIMITS.blockedDates) return "tooMany";
  const seen = new Set<string>();
  for (const d of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return "invalid";
    if (d.date < today) return "past";
    if (seen.has(d.date)) return "duplicate";
    seen.add(d.date);
    if ((d.reason ?? "").length > 120) return "reasonTooLong";
  }
  return null;
}

/** Today's date in India (the schedule's wall clock), as YYYY-MM-DD. */
export function todayInIndia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

import { istDateKey } from "@/lib/bookings/time";
import { rangeDaysInclusive } from "@/lib/temples/admin-form";
import type { Bucket, DateRange } from "./types";

/** The API caps a stats range at 366 days (decision 5). */
export const MAX_RANGE_DAYS = 366;
/** A settlement statement (and its CSV) is capped at 92 days, like the admin settlement report. */
export const MAX_SETTLEMENT_DAYS = 92;
export const DEFAULT_PRESET: RangePreset = "last30";

export const RANGE_PRESETS = [
  "today",
  "last7",
  "last30",
  "last90",
  "thisMonth",
  "lastMonth",
  "thisFy",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

const DAY_MS = 86_400_000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const parse = (key: string) => Date.parse(`${key}T00:00:00Z`);
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** `key` plus `days` (may be negative), on the calendar, no time zone involved. */
export function addDays(key: string, days: number): string {
  return format(parse(key) + days * DAY_MS);
}

/** Today in India (IST), `YYYY-MM-DD`. */
export const todayIst = (now: Date = new Date()): string => istDateKey(now);

function startOfMonth(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

function endOfMonth(key: string): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return format(Date.UTC(y, m, 0)); // day 0 of the next month = last day of this one
}

/** The Indian financial year containing `key`: 1 April to 31 March. */
function financialYearStart(key: string): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return `${m >= 4 ? y : y - 1}-04-01`;
}

/** The inclusive IST range a preset means at `now`. Ranges never reach past today (except none). */
export function rangeForPreset(preset: RangePreset, now: Date = new Date()): DateRange {
  const today = todayIst(now);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "last90":
      return { from: addDays(today, -89), to: today };
    case "thisMonth":
      return { from: startOfMonth(today), to: today };
    case "lastMonth": {
      const lastOfPrev = addDays(startOfMonth(today), -1);
      return { from: startOfMonth(lastOfPrev), to: endOfMonth(lastOfPrev) };
    }
    case "thisFy":
      return { from: financialYearStart(today), to: today };
  }
}

/** The preset a range equals right now, or null for a custom range. */
export function matchPreset(
  range: DateRange,
  now: Date = new Date(),
): RangePreset | null {
  return (
    RANGE_PRESETS.find((p) => {
      const r = rangeForPreset(p, now);
      return r.from === range.from && r.to === range.to;
    }) ?? null
  );
}

export type RangeProblem = "invalid" | "order" | "tooLong";

/** What is wrong with a range (empty when it can be sent). The API answers 422 RANGE_TOO_LARGE past the limit. */
export function rangeProblem(
  range: DateRange,
  maxDays: number = MAX_RANGE_DAYS,
): RangeProblem | null {
  if (!DATE_KEY.test(range.from) || !DATE_KEY.test(range.to)) return "invalid";
  if (Number.isNaN(parse(range.from)) || Number.isNaN(parse(range.to))) return "invalid";
  const days = rangeDaysInclusive(range.from, range.to);
  if (days === null) return "order";
  return days > maxDays ? "tooLong" : null;
}

/** Inclusive length in days (null for an invalid range). */
export const rangeLength = (range: DateRange): number | null =>
  rangeDaysInclusive(range.from, range.to);

/** The period of the same length that ends the day before `range` starts (the `compare=true` comparison). */
export function previousRange(range: DateRange): DateRange | null {
  const days = rangeLength(range);
  if (days === null) return null;
  const to = addDays(range.from, -1);
  return { from: addDays(to, -(days - 1)), to };
}

/** A sensible chart bucket: days up to a month, weeks up to ~4 months, months beyond. */
export function defaultBucket(range: DateRange): Bucket {
  const days = rangeLength(range) ?? 0;
  if (days <= 31) return "day";
  if (days <= 120) return "week";
  return "month";
}

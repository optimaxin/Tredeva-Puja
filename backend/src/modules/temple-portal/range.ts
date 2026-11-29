import { invalidRange, rangeTooLarge } from './errors.js';
import { STATS_DEFAULT_DAYS } from './constants.js';

/** IST is UTC+05:30 all year (no daylight saving), so a day is a fixed 24 h window. Pure helpers, no I/O. */
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export const BUCKETS = ['day', 'week', 'month'] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface DayRange {
  from: string;
  to: string;
}

export interface ResolvedRange extends DayRange {
  /** `[start, end)` as UTC instants: IST midnight of `from` and IST midnight after `to`. */
  start: Date;
  end: Date;
  days: number;
}

/** `YYYY-MM-DD` as UTC midnight (ms), or null when it is not a real calendar date. */
export function parseDay(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms;
}

/** The IST calendar day of an instant. */
export const istDay = (d: Date): string =>
  new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const ms = parseDay(day);
  if (ms === null) throw new RangeError(`not a day: ${day}`);
  return new Date(ms + n * DAY_MS).toISOString().slice(0, 10);
}

/** The UTC instant of IST midnight at the start of `day`. */
export const istStartOf = (day: string): Date => {
  const ms = parseDay(day);
  if (ms === null) throw new RangeError(`not a day: ${day}`);
  return new Date(ms - IST_OFFSET_MS);
};

/** `2026-12-01T10:30:00+05:30` for an instant (CSV cells). */
export const istIso = (d: Date): string =>
  `${new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;

function build(from: string, to: string): ResolvedRange {
  const a = parseDay(from);
  const b = parseDay(to);
  if (a === null || b === null) throw invalidRange('from and to must be real dates (YYYY-MM-DD)');
  return {
    from,
    to,
    start: new Date(a - IST_OFFSET_MS),
    end: new Date(b + DAY_MS - IST_OFFSET_MS),
    days: (b - a) / DAY_MS + 1,
  };
}

/**
 * Resolves the optional `from` / `to` of a request into an inclusive IST range. Neither: the last 30 days ending today;
 * only `from`: up to today; only `to`: the 30 days ending there. `to` before `from` is 400 VALIDATION_ERROR; a range
 * longer than `maxDays` is 422 RANGE_TOO_LARGE.
 */
export function resolveRange(
  input: { from?: string | undefined; to?: string | undefined },
  now: Date,
  maxDays: number,
): ResolvedRange {
  const today = istDay(now);
  const to = input.to ?? (input.from && input.from > today ? input.from : today);
  const from = input.from ?? addDays(to, -(STATS_DEFAULT_DAYS - 1));
  const range = build(from, to);
  if (range.days < 1) throw invalidRange('to must not be before from');
  if (range.days > maxDays) throw rangeTooLarge(maxDays);
  return range;
}

/** The period of the same length that ends the day before `r` starts (`compare=true`). */
export function previousRange(r: ResolvedRange): ResolvedRange {
  const to = addDays(r.from, -1);
  return build(addDays(to, -(r.days - 1)), to);
}

/** The first IST day of the bucket a day falls in (weeks start on Monday, like Postgres date_trunc). */
export function bucketStart(day: string, bucket: Bucket): string {
  if (bucket === 'day') return day;
  if (bucket === 'month') return `${day.slice(0, 8)}01`;
  const ms = parseDay(day);
  if (ms === null) throw new RangeError(`not a day: ${day}`);
  const dow = new Date(ms).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** Every bucket start from the one containing `from` to the one containing `to` (for zero-filling a series). */
export function bucketStarts(from: string, to: string, bucket: Bucket): string[] {
  const out: string[] = [];
  let cur = bucketStart(from, bucket);
  const last = bucketStart(to, bucket);
  // Bounded: a range is at most 366 days, so at most 367 buckets.
  for (let i = 0; i < 400 && cur <= last; i++) {
    out.push(cur);
    if (bucket === 'day') cur = addDays(cur, 1);
    else if (bucket === 'week') cur = addDays(cur, 7);
    else {
      const y = Number(cur.slice(0, 4));
      const m = Number(cur.slice(5, 7));
      cur = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    }
  }
  return out;
}

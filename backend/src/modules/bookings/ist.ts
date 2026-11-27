/**
 * India has no DST, so IST is a fixed UTC+05:30 and wall-clock maths needs no timezone database.
 * Every "date", "hour" and "weekday" in the booking rules is an IST one (docs/PHASE5_CONTRACT.md).
 */
export const IST_OFFSET_MINUTES = 330;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

export interface IstParts {
  /** YYYY-MM-DD */
  date: string;
  hour: number;
  minute: number;
  /** 0 = Sunday ... 6 = Saturday (same convention as pandit_weekly_availability) */
  weekday: number;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function istParts(instant: Date): IstParts {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MINUTES * MS_PER_MINUTE);
  return {
    date: `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(),
  };
}

/** The instant at which `date` (IST calendar day) has `minutesOfDay` on the IST wall clock. */
export function istInstant(date: string, minutesOfDay: number): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + (minutesOfDay - IST_OFFSET_MINUTES) * MS_PER_MINUTE);
}

/** `YYYY-MM-DD` of the IST day `days` after `date`. */
export function addIstDays(date: string, days: number): string {
  return istParts(new Date(istInstant(date, 0).getTime() + days * MS_PER_DAY)).date;
}

/** "HH:MM" (or "HH:MM:SS") to minutes since midnight. */
export function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

export const addMinutes = (d: Date, minutes: number): Date =>
  new Date(d.getTime() + minutes * MS_PER_MINUTE);
export const minutesBetween = (from: Date, to: Date): number =>
  (to.getTime() - from.getTime()) / MS_PER_MINUTE;

/** Which Indian financial year (April to March) an instant falls in, e.g. "2026-27". */
export function fiscalYear(instant: Date): string {
  const p = istParts(instant);
  const year = Number(p.date.slice(0, 4));
  const month = Number(p.date.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${pad((start + 1) % 100)}`;
}

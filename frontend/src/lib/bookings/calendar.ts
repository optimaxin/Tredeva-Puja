/** One month of the booking calendar: `lead` empty cells (Monday-first) then the days. */
export interface CalendarMonth {
  /** YYYY-MM */
  month: string;
  /** First day of the month, YYYY-MM-DD (for the heading). */
  first: string;
  lead: number;
  days: string[];
}

/** Monday = 0 … Sunday = 6 for a YYYY-MM-DD key (no time zone shift). */
export const mondayIndex = (key: string): number =>
  (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;

/** Groups consecutive YYYY-MM-DD keys by month, so a window across a month end shows two grids. */
export function groupByMonth(keys: readonly string[]): CalendarMonth[] {
  const out: CalendarMonth[] = [];
  for (const key of keys) {
    const month = key.slice(0, 7);
    let m = out.at(-1);
    if (!m || m.month !== month) {
      m = { month, first: key, lead: mondayIndex(key), days: [] };
      out.push(m);
    }
    m.days.push(key);
  }
  return out;
}

/** "6" for 600 bps, "7.5" for 750: the premium as a percentage number for display. */
export const bpsToPercent = (bps: number): string => String(Math.round(bps) / 100);

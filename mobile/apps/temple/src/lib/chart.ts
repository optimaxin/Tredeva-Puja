/** Chart text helpers kept out of the screens so they can be tested. The mobile charts are plain Views (no SVG dependency). */
import { formatDayKey } from "./time";
import type { Bucket, TimeseriesMetric, TimeseriesPoint } from "./types";

/** Compact axis number in the Indian system: 950, 12K, 3.4L (lakh), 1.2Cr. */
export function compactNumber(value: number): string {
  const abs = Math.abs(value);
  const trim = (n: number) => String(Number(n.toFixed(1)));
  if (abs >= 10_000_000) return `${trim(value / 10_000_000)}Cr`;
  if (abs >= 100_000) return `${trim(value / 100_000)}L`;
  if (abs >= 10_000) return `${trim(value / 1000)}K`;
  return String(Math.round(value));
}

export const isMoneyMetric = (metric: TimeseriesMetric): boolean =>
  metric === "chadawa_offering" || metric === "puja_gross";

export interface SeriesSummary {
  total: number;
  peak: TimeseriesPoint | null;
  nonZeroBuckets: number;
}

export function summarise(points: readonly TimeseriesPoint[]): SeriesSummary {
  let total = 0;
  let peak: TimeseriesPoint | null = null;
  let nonZero = 0;
  for (const p of points) {
    total += p.value;
    if (p.value > 0) nonZero += 1;
    if (!peak || p.value > peak.value) peak = p;
  }
  return { total, peak: peak && peak.value > 0 ? peak : null, nonZeroBuckets: nonZero };
}

/** Bar heights as 0..1 of the tallest bar (0 when everything is 0). */
export function barFractions(points: readonly TimeseriesPoint[]): number[] {
  const max = points.reduce((m, p) => (p.value > m ? p.value : m), 0);
  return points.map((p) => (max <= 0 ? 0 : Math.max(0, p.value) / max));
}

/** Which x-axis labels to print so they never collide: at most `max`, evenly spread, always the first. */
export function labelIndexes(n: number, max: number): number[] {
  if (n <= 0) return [];
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const step = (n - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(Math.round(i * step));
  return [...new Set(out)];
}

/** A bucket's label: the day for day buckets, "Week of <day>" (via `weekOf`) for weeks, "Nov 2026" for months. */
export function bucketLabel(bucket: Bucket, key: string, locale: string, weekOf: (date: string) => string): string {
  const day = formatDayKey(key, locale);
  if (bucket === "week") return weekOf(day);
  if (bucket === "month") return day.replace(/^\d+\s/, "");
  return day;
}

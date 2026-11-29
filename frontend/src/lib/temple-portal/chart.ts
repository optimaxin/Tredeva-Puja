/**
 * Chart geometry and text, kept out of the SVG components so it can be tested. No chart library:
 * the charts are small inline SVG (dataviz guidance: thin marks, one axis, recessive grid).
 */
import type { TimeseriesMetric, TimeseriesPoint } from "./types";

/** A "nice" ceiling and tick step for a 0-based axis (1, 2, 2.5, 5 x 10^n). */
export function niceScale(
  max: number,
  targetTicks = 4,
): { max: number; step: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0)
    return { max: 4, step: 1, ticks: [0, 1, 2, 3, 4] };
  const rough = max / targetTicks;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const frac = rough / pow;
  const unit = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  const step = unit * pow;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(Number(v.toFixed(6)));
  return { max: top, step, ticks };
}

/** Pixel position of a value on a 0..max axis that runs from `size` (0) to 0 (max). */
export const scaleY = (value: number, max: number, size: number): number =>
  max <= 0 ? size : size - (Math.max(0, value) / max) * size;

/** x of point `i` of `n` across `width` (a single point sits in the middle). */
export const scaleX = (i: number, n: number, width: number): number =>
  n <= 1 ? width / 2 : (i / (n - 1)) * width;

/** The point index nearest to an x position (for the hover readout). */
export function nearestIndex(x: number, n: number, width: number): number {
  if (n <= 1) return 0;
  return Math.min(n - 1, Math.max(0, Math.round((x / width) * (n - 1))));
}

/** SVG path "M x y L x y ..." through the points. */
export function linePath(points: readonly { x: number; y: number }[]): string {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
}

/** The same path closed down to the baseline, for the 10% area wash. */
export function areaPath(
  points: readonly { x: number; y: number }[],
  baseline: number,
): string {
  if (points.length === 0) return "";
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${linePath(points)} L${last.x.toFixed(1)} ${baseline} L${first.x.toFixed(1)} ${baseline} Z`;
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

/** Compact axis number: 950, 1.2K, 12K, 3.4L (lakh), 1.2Cr, in the Indian system. */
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

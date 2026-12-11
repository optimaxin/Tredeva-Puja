/**
 * Period-over-period change for the stat cards. Pure so it can be tested: `current` and
 * `previous` are plain numbers (paise, counts or basis points); the card decides what "good"
 * means (more received is good, more failed or refunded is not).
 */
export type DeltaDirection = "up" | "down" | "flat" | "new" | "none";

export interface Delta {
  direction: DeltaDirection;
  /** Whole percent, absolute (rounded). Undefined for "new" and "none". */
  percent?: number;
  /** current - previous. */
  diff: number;
}

/**
 * - no previous value (comparison not loaded): "none"
 * - previous 0 and current > 0: "new" (a percent of zero is meaningless)
 * - equal (or both 0): "flat"
 */
export function computeDelta(
  current: number,
  previous: number | null | undefined,
): Delta {
  if (previous === null || previous === undefined || !Number.isFinite(previous)) {
    return { direction: "none", diff: 0 };
  }
  const diff = current - previous;
  if (diff === 0) return { direction: "flat", percent: 0, diff };
  if (previous === 0) return { direction: current > 0 ? "new" : "flat", diff };
  const percent = Math.round((Math.abs(diff) / Math.abs(previous)) * 100);
  return { direction: diff > 0 ? "up" : "down", percent, diff };
}

export type DeltaTone = "good" | "bad" | "neutral";

/** Colour meaning: direction crossed with whether more of this number is good. */
export function deltaTone(delta: Delta, upIsGood: boolean | null): DeltaTone {
  if (upIsGood === null || delta.direction === "flat" || delta.direction === "none")
    return "neutral";
  const up = delta.direction === "up" || delta.direction === "new";
  return up === upIsGood ? "good" : "bad";
}

/** "+12%", "-8%", "0%", "New" (key, not text, so the UI can translate), "" when nothing to show. */
export function deltaLabel(delta: Delta): string {
  switch (delta.direction) {
    case "up":
      return `+${delta.percent}%`;
    case "down":
      return `-${delta.percent}%`;
    case "flat":
      return "0%";
    default:
      return "";
  }
}

/** Percent changes above this read as "999%+" (a tiny previous period would otherwise shout). */
export const MAX_PERCENT_SHOWN = 999;
export function capPercent(delta: Delta): Delta {
  return delta.percent !== undefined && delta.percent > MAX_PERCENT_SHOWN
    ? { ...delta, percent: MAX_PERCENT_SHOWN }
    : delta;
}

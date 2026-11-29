/**
 * Marker lookups for the player: which mantra is on screen, which step is current. Pure and
 * allocation-light (called on every `timeupdate`, a few times a second).
 */
import type { MantraMarker, StepMarker } from "../types";

interface Timed {
  startMs: number;
  endMs?: number | undefined;
}

/** Sorted copy by start time (ties keep input order). */
export function sortByStart<T extends Timed>(markers: readonly T[]): T[] {
  return [...markers].sort((a, b) => a.startMs - b.startMs);
}

/** Index of the last marker with `startMs <= ms` in a list sorted by start, or -1. Binary search. */
export function lastStartedIndex(sorted: readonly Timed[], ms: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]!.startMs <= ms) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * The mantra to show at `ms`: the latest one that started and has not ended (`startMs <= ms <
 * endMs`). Between mantras (or after the last) nothing shows. `sorted` must be sorted by start.
 */
export function activeMantra(
  sorted: readonly MantraMarker[],
  ms: number,
): MantraMarker | null {
  const i = lastStartedIndex(sorted, ms);
  if (i < 0) return null;
  const m = sorted[i]!;
  return ms < m.endMs ? m : null;
}

/**
 * The current step: the latest one that has started. A step with an `endMs` stops being current
 * when it ends; a step without one lasts until the next step starts.
 */
export function activeStepIndex(sorted: readonly StepMarker[], ms: number): number {
  const i = lastStartedIndex(sorted, ms);
  if (i < 0) return -1;
  const s = sorted[i]!;
  if (s.endMs !== undefined && ms >= s.endMs) return -1;
  return i;
}

/** The start of the previous step (for "back"): restarts the current step when more than 3 s in. */
export function previousStepStart(
  sorted: readonly StepMarker[],
  ms: number,
  graceMs = 3000,
): number {
  const i = lastStartedIndex(sorted, ms);
  if (i < 0) return 0;
  if (ms - sorted[i]!.startMs > graceMs || i === 0) return sorted[i]!.startMs;
  return sorted[i - 1]!.startMs;
}

/** The start of the next step after `ms`, or null when there is none. */
export function nextStepStart(sorted: readonly StepMarker[], ms: number): number | null {
  const i = lastStartedIndex(sorted, ms);
  const next = sorted[i + 1];
  return next ? next.startMs : null;
}

export type MantraLanguage = "hi" | "en";

export interface MantraLines {
  /** The large line. Devanagari first, always. */
  primary: string;
  /** Secondary lines, in order, empty strings removed. */
  secondary: string[];
}

/**
 * What the overlay prints. Devanagari (`textHi`) is always the main line. The secondary lines
 * depend on the language toggle: in "hi" the transliteration; in "en" the transliteration and
 * then the English meaning. Absent fields are skipped, never printed blank.
 */
export function mantraLines(m: MantraMarker, language: MantraLanguage): MantraLines {
  const secondary: string[] = [];
  const tr = m.transliteration?.trim();
  const en = m.textEn?.trim();
  if (tr) secondary.push(tr);
  if (language === "en" && en) secondary.push(en);
  return { primary: m.textHi, secondary };
}

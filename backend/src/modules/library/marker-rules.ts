import { MAX_MARKERS } from './constants.js';
import type { MarkerInput } from './repositories/records.js';

export interface MarkerProblem {
  path: string;
  message: string;
}

/**
 * Marker rules (docs/PHASE8_CONTRACT.md, decision 10): at most 500; per kind sorted by start, no equal starts, no
 * overlap where an `endMs` is given (a step without an end runs until the next one); every start (and end) inside the
 * duration when it is known. Pure: the service runs it before it stores anything.
 */
export function validateMarkers(
  markers: readonly MarkerInput[],
  durationSeconds: number | null,
): MarkerProblem[] {
  const problems: MarkerProblem[] = [];
  if (markers.length > MAX_MARKERS) {
    problems.push({ path: 'markers', message: `At most ${MAX_MARKERS} markers` });
    return problems;
  }
  const durationMs = durationSeconds === null ? null : durationSeconds * 1000;
  markers.forEach((m, i) => {
    if (m.endMs !== null && m.endMs <= m.startMs) {
      problems.push({ path: `markers.${i}.endMs`, message: 'endMs must be after startMs' });
    }
    if (durationMs !== null) {
      if (m.startMs >= durationMs) {
        problems.push({
          path: `markers.${i}.startMs`,
          message: 'startMs is beyond the video duration',
        });
      }
      if (m.endMs !== null && m.endMs > durationMs) {
        problems.push({
          path: `markers.${i}.endMs`,
          message: 'endMs is beyond the video duration',
        });
      }
    }
  });
  for (const kind of ['mantra', 'step'] as const) {
    const ofKind = markers
      .map((m, i) => ({ m, i }))
      .filter((x) => x.m.kind === kind)
      .sort((a, b) => a.m.startMs - b.m.startMs || a.i - b.i);
    for (let k = 1; k < ofKind.length; k++) {
      const prev = ofKind[k - 1]!;
      const cur = ofKind[k]!;
      if (cur.m.startMs === prev.m.startMs) {
        problems.push({
          path: `markers.${cur.i}.startMs`,
          message: `Two ${kind} markers start at the same time`,
        });
      } else if (prev.m.endMs !== null && cur.m.startMs < prev.m.endMs) {
        problems.push({
          path: `markers.${cur.i}.startMs`,
          message: `This ${kind} marker overlaps the previous one`,
        });
      }
    }
  }
  return problems;
}

/** Largest time any marker reaches (start or end), for the publish check against the final duration. */
export const lastMarkerMs = (
  markers: readonly { startMs: number; endMs: number | null }[],
): number => markers.reduce((max, m) => Math.max(max, m.startMs, m.endMs ?? 0), 0);

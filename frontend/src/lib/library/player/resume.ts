/**
 * Resume and completion rules (docs/PHASE8_CONTRACT.md decision 14).
 */

/** A video counts as watched once the position reaches this share of its duration. */
export const COMPLETED_RATIO = 0.95;
/** Positions this close to the start are not worth resuming. */
export const MIN_RESUME_MS = 5_000;
/** Resume a little before the saved point so the viewer regains context. */
export const REWIND_MS = 3_000;

/** True once `positionMs >= 95 %` of `durationMs`. Unknown or zero duration never completes. */
export function isCompleted(positionMs: number, durationMs: number): boolean {
  if (!Number.isFinite(positionMs) || !Number.isFinite(durationMs) || durationMs <= 0)
    return false;
  return positionMs >= durationMs * COMPLETED_RATIO;
}

/** `completed` never goes back to false (the server rule, mirrored for the optimistic UI). */
export const keepCompleted = (
  previous: boolean,
  positionMs: number,
  durationMs: number,
) => previous || isCompleted(positionMs, durationMs);

/**
 * Where playback should start, in ms.
 *  - no saved point, or one under 5 s: the beginning
 *  - a finished video (>= 95 %): the beginning (watch again)
 *  - otherwise the saved point minus a 3 s rewind (never below 0, never past the end)
 */
export function resumePositionMs(args: {
  savedMs: number | null | undefined;
  durationMs: number | null | undefined;
}): number {
  const saved = args.savedMs;
  if (saved === null || saved === undefined || !Number.isFinite(saved)) return 0;
  if (saved < MIN_RESUME_MS) return 0;
  const duration = args.durationMs;
  if (duration && duration > 0) {
    if (isCompleted(saved, duration)) return 0;
    return Math.max(0, Math.min(saved - REWIND_MS, duration));
  }
  return Math.max(0, saved - REWIND_MS);
}

/**
 * Progress saving (decision 14: upserted at most every 10 s, plus on pause and when the page is
 * left). A tiny state machine so the rule is testable without timers or a DOM.
 */
import { isCompleted } from "./resume";

export const SAVE_INTERVAL_MS = 10_000;
/** Do not write a position that barely moved. */
export const MIN_DELTA_MS = 1_000;

export type SaveReason = "tick" | "pause" | "unload" | "ended";

export interface ProgressSaver {
  /**
   * Called on every `timeupdate` (and with a reason on pause/unload/ended). Returns the payload to
   * send, or null when nothing should be sent now.
   */
  offer(args: {
    nowMs: number;
    positionMs: number;
    durationMs: number;
    reason: SaveReason;
  }): { positionMs: number; durationMs: number; completed: boolean } | null;
  /** The last position that was handed out. */
  lastSavedMs(): number | null;
}

export function createProgressSaver(
  intervalMs = SAVE_INTERVAL_MS,
  minDeltaMs = MIN_DELTA_MS,
): ProgressSaver {
  let lastAt: number | null = null;
  let lastPos: number | null = null;
  let completedSent = false;
  return {
    offer({ nowMs, positionMs, durationMs, reason }) {
      if (!Number.isFinite(positionMs) || positionMs < 0) return null;
      if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
      const pos = Math.min(Math.round(positionMs), Math.round(durationMs));
      const completed = completedSent || isCompleted(pos, durationMs);
      const forced = reason !== "tick";
      if (!forced) {
        if (lastAt !== null && nowMs - lastAt < intervalMs) {
          // The 95 % crossing is sent at once so "completed" does not wait up to 10 s.
          if (!(completed && !completedSent)) return null;
        }
      }
      // A forced save of an unchanged position is noise, except the first completion.
      if (
        lastPos !== null &&
        Math.abs(pos - lastPos) < minDeltaMs &&
        !(completed && !completedSent)
      )
        return null;
      lastAt = nowMs;
      lastPos = pos;
      if (completed) completedSent = true;
      return { positionMs: pos, durationMs: Math.round(durationMs), completed };
    },
    lastSavedMs: () => lastPos,
  };
}

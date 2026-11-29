/**
 * Connection-quality watchdog: the room reports `excellent | good | poor | lost | unknown` for the
 * local participant. A short dip is normal; a sustained `poor`/`lost` while video is on drops the
 * call to audio-only (decision: "automatic fallback ... on connection quality drop").
 */
export type ConnectionQualityName = "excellent" | "good" | "poor" | "lost" | "unknown";

export const POOR_FOR_MS = 8_000;

export interface QualityMonitor {
  /** Feed every quality change. Returns "fallback" once, when poor has lasted long enough. */
  update(quality: ConnectionQualityName, nowMs: number): "fallback" | null;
  reset(): void;
}

export function createQualityMonitor(poorForMs = POOR_FOR_MS): QualityMonitor {
  let poorSince: number | null = null;
  let fired = false;
  return {
    update(quality, nowMs) {
      if (quality === "poor" || quality === "lost") {
        if (poorSince === null) poorSince = nowMs;
        if (!fired && nowMs - poorSince >= poorForMs) {
          fired = true;
          return "fallback";
        }
        return null;
      }
      if (quality === "excellent" || quality === "good") poorSince = null;
      // "unknown" neither starts nor clears a poor spell.
      return null;
    },
    reset() {
      poorSince = null;
      fired = false;
    },
  };
}

/**
 * The monitor only sees changes, so a steady `poor` would never cross the threshold on its own:
 * the hook also calls this on a timer with the latest known quality.
 */
export const isPoor = (q: ConnectionQualityName) => q === "poor" || q === "lost";

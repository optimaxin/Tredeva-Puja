/**
 * Playback URL lifetime (decision 9: a path-token URL, 4 h TTL; the player re-requests a token
 * when it gets a 403 mid-play). Pure helpers; the hook owns the timers.
 */

/** Refresh this long before the token expires, so a segment request never races the expiry. */
export const REFRESH_SKEW_MS = 5 * 60_000;
/** At most one forced refresh in this window, so a persistent 403 cannot loop. */
export const REFRESH_COOLDOWN_MS = 10_000;
/** After this many failed forced refreshes in a row the player gives up with an error. */
export const MAX_REFRESH_FAILURES = 3;

/** Epoch ms of an ISO time, or NaN. */
export const expiryMs = (expiresAt: string): number => Date.parse(expiresAt);

export function isExpired(expiresAt: string, nowMs: number): boolean {
  const at = expiryMs(expiresAt);
  return Number.isFinite(at) && nowMs >= at;
}

/** Milliseconds from now until the proactive refresh should run (0 = now). `null` when the expiry is unknown. */
export function msUntilRefresh(
  expiresAt: string,
  nowMs: number,
  skewMs = REFRESH_SKEW_MS,
): number | null {
  const at = expiryMs(expiresAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, at - skewMs - nowMs);
}

/** Whether a token request made for a 403 may go out now (cooldown) and is still within the failure budget. */
export function mayRefreshOn403(args: {
  lastRefreshAtMs: number | null;
  nowMs: number;
  failures: number;
}): boolean {
  if (args.failures >= MAX_REFRESH_FAILURES) return false;
  if (args.lastRefreshAtMs === null) return true;
  return args.nowMs - args.lastRefreshAtMs >= REFRESH_COOLDOWN_MS;
}

/**
 * The same stream at a new token: keep the position and whether it was playing. The caller loads
 * `hlsUrl` and seeks to `positionMs` once the manifest is parsed.
 */
export interface RefreshPlan {
  positionMs: number;
  wasPlaying: boolean;
}
export const planRefresh = (positionMs: number, paused: boolean): RefreshPlan => ({
  positionMs: Math.max(0, Math.floor(positionMs)),
  wasPlaying: !paused,
});

/**
 * Decides what to do with an hls.js error event (a plain-data mirror of its `ErrorData`, so this
 * stays testable without hls.js).
 */
export interface HlsErrorLike {
  type: string; // "networkError" | "mediaError" | "otherError" | ...
  details?: string;
  fatal: boolean;
  response?: { code?: number } | null;
}

export type HlsAction =
  /** Re-request the playback token and reload at the same position. */
  | "refresh-token"
  /** hls.js `startLoad()` (a transient network error). */
  | "retry-network"
  /** hls.js `recoverMediaError()`. */
  | "recover-media"
  /** Show a real player error. */
  | "fail"
  /** Not fatal: hls.js handles it itself. */
  | "ignore";

export function classifyHlsError(error: HlsErrorLike): HlsAction {
  const code = error.response?.code;
  // A 403 means the path token expired or was rejected: this is also the case for non-fatal
  // fragment errors that hls.js will retry in vain, so act before it gives up.
  if (code === 403 && error.type === "networkError") return "refresh-token";
  if (!error.fatal) return "ignore";
  if (error.type === "networkError") return "retry-network";
  if (error.type === "mediaError") return "recover-media";
  return "fail";
}

/** A fatal media error is recovered a few times, then it is a failure. */
export const MAX_MEDIA_RECOVERIES = 3;
export const MAX_NETWORK_RETRIES = 3;

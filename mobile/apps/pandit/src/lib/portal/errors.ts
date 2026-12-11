/** Messages come from the web catalogue `identityErrors.<CODE>` (every backend code has one); unknown codes use UNKNOWN. */
export function identityErrorKey(code: string | undefined, status?: number): string {
  if (code) return `identityErrors.${code}`;
  if (status === 0) return "identityErrors.NETWORK_ERROR";
  return "identityErrors.UNKNOWN";
}

/** `details.attemptsLeft` of a 409 OTP_INVALID. */
export function attemptsLeftFromDetails(code: string | undefined, details: unknown): number | null {
  if (code !== "OTP_INVALID") return null;
  const v = (details as { attemptsLeft?: unknown } | undefined)?.attemptsLeft;
  return typeof v === "number" ? v : null;
}

/** `details.retryAfterSeconds` of a 423 OTP_LOCKED / 429 OTP_RATE_LIMITED. */
export function retryAfterFromDetails(code: string | undefined, details: unknown): number | null {
  if (code !== "OTP_LOCKED" && code !== "OTP_RATE_LIMITED") return null;
  const v = (details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  return typeof v === "number" ? v : null;
}

/** "2:05" or "1:02:05" for a lock countdown. */
export function formatLock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

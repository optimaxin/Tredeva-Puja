/** "7:05" or "1:02:03" for a position in ms (never negative). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Whole minutes, at least 1, for a card ("12 min"). */
export function durationMinutes(seconds: number): number {
  return Math.max(1, Math.round(seconds / 60));
}

/**
 * Parses "m:ss", "h:mm:ss" or plain seconds ("90", "90.5") into ms. Returns null when it is not
 * a time. Used by the admin markers editor.
 */
export function parseClock(text: string): number | null {
  const value = text.trim();
  if (!value) return null;
  const parts = value.split(":");
  if (parts.length > 3) return null;
  let seconds = 0;
  for (const part of parts) {
    if (!/^\d+(\.\d+)?$/.test(part)) return null;
    seconds = seconds * 60 + Number(part);
  }
  if (parts.length > 1) {
    // m:ss / h:mm:ss: every part after the first is below 60.
    if (parts.slice(1).some((p) => Number(p) >= 60)) return null;
  }
  return Math.round(seconds * 1000);
}

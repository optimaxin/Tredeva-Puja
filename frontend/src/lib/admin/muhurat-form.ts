/** Admin form helpers for Shubh Muhurat: the form works in IST wall-clock, the API in ISO instants. */
const IST_OFFSET_MS = 330 * 60_000;

/** "2026-12-20" + "11:40" (IST) -> "2026-12-20T11:40:00+05:30". Null when either part is not valid. */
export function istToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const iso = `${date}T${time}:00+05:30`;
  return Number.isNaN(new Date(iso).getTime()) ? null : iso;
}

/** An ISO instant -> the IST date ("YYYY-MM-DD") and time ("HH:MM") the form shows. */
export function isoToIst(iso: string): { date: string; time: string } {
  const shifted = new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

/** The premium the admin types as a percentage ("6", "7.5") -> basis points; null when not 0-30 %. */
export function percentToBps(text: string): number | null {
  const v = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const bps = Math.round(Number(v) * 100);
  return bps >= 0 && bps <= 3000 ? bps : null;
}

/** Window validity: both ends set, end after start, at most 24 hours. */
export function windowProblem(startIso: string | null, endIso: string | null): boolean {
  if (!startIso || !endIso) return true;
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  return ms <= 0 || ms > 24 * 3_600_000;
}

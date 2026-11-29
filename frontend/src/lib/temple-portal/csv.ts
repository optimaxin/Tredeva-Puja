import { query } from "@/lib/api/send";
import type { DateRange } from "./types";

export type CsvKind = "chadawa" | "bookings" | "settlements" | "roster";

/** The API path of an export (contract "Exports"). Only the IST range is sent (ASSUMED: no list filters). */
export function exportPath(kind: Exclude<CsvKind, "roster">, range: DateRange): string;
export function exportPath(kind: "roster", range: undefined, slotId: string): string;
export function exportPath(kind: CsvKind, range?: DateRange, slotId?: string): string {
  if (kind === "roster")
    return `/temple/export/roster/${encodeURIComponent(slotId ?? "")}`;
  return `/temple/export/${kind}${query({ from: range?.from, to: range?.to })}`;
}

const SAFE_PART = /[^a-z0-9-]+/g;
const part = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(SAFE_PART, "-")
    .replace(/^-+|-+$/g, "") || "x";

/**
 * `tredeva-<temple-slug>-<what>-<from>_<to>.csv` (decision 11). The server names the file
 * too; the browser download goes through a Blob, so the same name is built here. A roster has
 * no range: the slot's IST date stands for both ends.
 */
export function exportFilename(
  templeSlug: string,
  what: CsvKind,
  range: DateRange,
): string {
  return `tredeva-${part(templeSlug)}-${what}-${range.from}_${range.to}.csv`;
}

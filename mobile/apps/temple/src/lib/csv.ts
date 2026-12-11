import { query } from "@tredeva/shared";
import type { DateRange } from "./types";

export type CsvKind = "chadawa" | "bookings" | "settlements" | "roster";

/** The API path of an export (contract "Exports"). Only the IST range is sent. */
export function exportPath(kind: Exclude<CsvKind, "roster">, range: DateRange): string;
export function exportPath(kind: "roster", range: undefined, slotId: string): string;
export function exportPath(kind: CsvKind, range?: DateRange, slotId?: string): string {
  if (kind === "roster") return `/temple/export/roster/${encodeURIComponent(slotId ?? "")}`;
  return `/temple/export/${kind}${query({ from: range?.from, to: range?.to })}`;
}

const part = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "x";

/** `tredeva-<temple-slug>-<what>-<from>_<to>.csv` (decision 11). A roster has no range: the slot's IST date stands for both. */
export function exportFilename(templeSlug: string, what: CsvKind, range: DateRange): string {
  return `tredeva-${part(templeSlug)}-${what}-${range.from}_${range.to}.csv`;
}

/** The server prefixes a UTF-8 BOM for Excel; it is noise in a shared text message. */
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

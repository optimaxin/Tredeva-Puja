import { csvCell } from '../settlements/csv.js';
import { CSV_BOM } from './constants.js';

export { csvCell };

/**
 * One CSV row, CRLF terminated. Every text cell goes through `csvCell` (formula-injection guard: a text cell starting with
 * `= + - @ \t \r` is prefixed with a single quote; numbers stay numbers; quoting for commas, quotes and line breaks).
 */
export const csvRow = (cells: readonly (string | number | null | undefined)[]): string =>
  `${cells.map(csvCell).join(',')}\r\n`;

/** UTF-8 byte order mark first, so Excel opens Devanagari names correctly, then the header. */
export const csvStart = (header: readonly string[]): string => `${CSV_BOM}${csvRow(header)}`;

/** `tredeva-<temple-slug>-<what>-<from>_<to>.csv` (the slug is already `[a-z0-9-]`; anything else is stripped). */
export function exportFilename(templeSlug: string, what: string, from: string, to: string): string {
  const clean = (v: string) => v.replace(/[^A-Za-z0-9-]/g, '');
  return `tredeva-${clean(templeSlug)}-${clean(what)}-${clean(from)}_${clean(to)}.csv`;
}

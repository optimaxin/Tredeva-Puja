import type { SettlementLine } from './settlement-totals.js';

/**
 * One CSV cell, safe to open in a spreadsheet. A TEXT cell that starts (after any spaces) with `=`, `+`, `-`, `@`, a tab or
 * a carriage return would be run as a formula by Excel / Sheets (CSV injection), so it is prefixed with a single quote;
 * cells with a comma, quote or line break are quoted. Numbers are written as plain integers (never prefixed: `-5` stays a
 * number); `null` is an empty cell.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('csv numbers must be finite');
    return String(value);
  }
  let text = value;
  if (/^[\s]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text)) text = `'${text}`;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const IST_OFFSET_MS = 5.5 * 3_600_000;
/** `2026-12-01T10:30:00+05:30` for an instant. */
export function istIso(d: Date): string {
  return `${new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;
}

export const SETTLEMENT_CSV_HEADER = [
  'kind',
  'reference',
  'captured_at_ist',
  'gross_paise',
  'retained_paise',
  'fee_gst_paise',
  'transferred_paise',
  'refunded_paise',
  'transfer_status',
] as const;

/** Header + one row per line, CRLF line ends. The GST column is empty for temple puja lines (they carry no GST column). */
export function settlementCsv(lines: readonly SettlementLine[]): string {
  const rows = lines.map((l) =>
    [
      l.kind,
      l.reference,
      istIso(new Date(l.at)),
      l.grossPaise,
      l.retainedPaise,
      l.feeGstPaise ?? null,
      l.transferredPaise,
      l.refundedPaise,
      l.transferStatus,
    ]
      .map(csvCell)
      .join(','),
  );
  return [SETTLEMENT_CSV_HEADER.join(','), ...rows].join('\r\n') + '\r\n';
}

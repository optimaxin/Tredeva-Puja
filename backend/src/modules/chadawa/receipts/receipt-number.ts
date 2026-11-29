/** `TR/2026-27/000123`: Trideva receipt, financial year April-March, six digits, gapless per FY (counter row). */
export const RECEIPT_NUMBER_PATTERN = /^TR\/\d{4}-\d{2}\/\d{6}$/;

export function formatReceiptNumber(fiscalYear: string, sequence: number): string {
  if (!/^\d{4}-\d{2}$/.test(fiscalYear)) throw new RangeError(`bad fiscal year ${fiscalYear}`);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999) {
    throw new RangeError(`receipt sequence out of range: ${sequence}`);
  }
  return `TR/${fiscalYear}/${String(sequence).padStart(6, '0')}`;
}

/** The private storage key of a receipt PDF (inside the invoices bucket, own prefix). */
export const receiptStorageKey = (number: string): string =>
  `chadawa-receipts/${number.slice(3, 10)}/${number.replaceAll('/', '-')}.pdf`;

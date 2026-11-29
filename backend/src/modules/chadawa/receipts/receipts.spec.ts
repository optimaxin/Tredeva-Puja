import { fiscalYear } from '../../bookings/ist.js';
import {
  RECEIPT_NUMBER_PATTERN,
  formatReceiptNumber,
  receiptStorageKey,
} from './receipt-number.js';
import { renderReceiptPdf, type ReceiptContent } from './receipt-pdf.js';

/** Reads the text back from an UNCOMPRESSED pdfkit document: the hex strings of every `TJ` / `Tj` operator. */
function pdfText(pdf: Buffer): string {
  const src = pdf.toString('latin1');
  const lines: string[] = [];
  for (const m of src.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj/g)) {
    const hexes = [...(m[1] ?? m[2] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => h[1]!);
    if (m[2]) hexes.push(m[2]);
    lines.push(Buffer.from(hexes.join(''), 'hex').toString('latin1'));
  }
  return lines.join('\n');
}

describe('receipt numbering', () => {
  it('is TR/<FY>/<6 digits>, zero padded', () => {
    expect(formatReceiptNumber('2026-27', 1)).toBe('TR/2026-27/000001');
    expect(formatReceiptNumber('2026-27', 123)).toBe('TR/2026-27/000123');
    expect(formatReceiptNumber('2027-28', 999_999)).toBe('TR/2027-28/999999');
    expect(RECEIPT_NUMBER_PATTERN.test(formatReceiptNumber('2026-27', 42))).toBe(true);
  });

  it('refuses a bad fiscal year or a sequence out of range', () => {
    expect(() => formatReceiptNumber('2026', 1)).toThrow(RangeError);
    expect(() => formatReceiptNumber('2026-27', 0)).toThrow(RangeError);
    expect(() => formatReceiptNumber('2026-27', 1_000_000)).toThrow(RangeError);
    expect(() => formatReceiptNumber('2026-27', 1.5)).toThrow(RangeError);
  });

  it('rolls over on 1 April IST (the fiscal year of the IST date, not the UTC date)', () => {
    // 31 Mar 2027 23:59:59 IST = 18:29:59 UTC: still FY 2026-27
    expect(fiscalYear(new Date('2027-03-31T18:29:59Z'))).toBe('2026-27');
    // 1 Apr 2027 00:00:00 IST = 18:30:00 UTC on 31 Mar: already FY 2027-28
    expect(fiscalYear(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28');
    expect(formatReceiptNumber(fiscalYear(new Date('2027-03-31T18:30:00Z')), 1)).toBe(
      'TR/2027-28/000001',
    );
    // calendar year change inside a fiscal year
    expect(fiscalYear(new Date('2026-12-31T20:00:00Z'))).toBe('2026-27');
    expect(fiscalYear(new Date('2026-03-31T10:00:00Z'))).toBe('2025-26');
  });

  it('keeps the receipt PDF in its own prefix of the private bucket', () => {
    expect(receiptStorageKey('TR/2026-27/000123')).toBe(
      'chadawa-receipts/2026-27/TR-2026-27-000123.pdf',
    );
  });
});

const content = (over: Partial<ReceiptContent> = {}): ReceiptContent => ({
  number: 'TR/2026-27/000123',
  issuedAt: new Date('2026-12-01T05:00:00Z'),
  templeLegalName: 'Shri Kashi Vishwanath Temple Trust',
  templeRegistrationNo: 'REG/UP/1983/0042',
  reference: 'TC-ABC234',
  devoteeName: 'Asha Verma',
  offeringName: 'Prasad seva',
  sankalpNames: null,
  offeringPaise: 50_100,
  feePaise: 1503,
  feeGstPaise: 229,
  totalPaise: 51_603,
  paymentReference: 'pay_FAKE123',
  paidAt: new Date('2026-12-01T04:59:00Z'),
  ...over,
});

describe('renderReceiptPdf', () => {
  it('is a valid PDF titled with the receipt number', async () => {
    const pdf = await renderReceiptPdf(content());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-6).toString()).toContain('%%EOF');
    expect(pdf.includes(Buffer.from('(TR/2026-27/000123)'))).toBe(true);
  });

  it('puts the TEMPLE first (legal name, registration no.), Trideva only as facilitator', async () => {
    const text = pdfText(await renderReceiptPdf(content(), { compress: false }));
    const lines = text.split('\n');
    expect(lines[0]).toBe('Shri Kashi Vishwanath Temple Trust');
    expect(lines[1]).toBe('Registration no: REG/UP/1983/0042');
    expect(lines[2]).toBe('Offering receipt');
    for (const expected of [
      'Collected via Trideva Puja on behalf of Shri Kashi Vishwanath Temple Trust',
      'Receipt number: TR/2026-27/000123',
      'Booking reference: TC-ABC234',
      'Devotee: Asha Verma',
      'Payment reference: pay_FAKE123',
      'Prasad seva',
      'INR 501.00',
      'INR 15.03',
      'INR 516.03',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).toContain('Offering to Shri Kashi Vishwanath Temple Trust');
    expect(text).toContain('Convenience fee (Trideva Puja, inclusive of GST INR 2.29)');
  });

  it('makes no GST claim on the fee line when no GST was charged on it', async () => {
    const text = pdfText(await renderReceiptPdf(content({ feeGstPaise: 0 }), { compress: false }));
    expect(text).toContain('Convenience fee (Trideva Puja)');
    expect(text).not.toContain('inclusive of GST');
  });

  it('prints the admin-configured tax note instead of the default when one is set', async () => {
    const note = 'Offering received as a voluntary donation on behalf of the trust (CA confirmed).';
    const text = pdfText(await renderReceiptPdf(content({ taxNote: note }), { compress: false }));
    // The PDF text is wrapped at the page width, so compare with whitespace collapsed.
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain('voluntary donation on behalf of the trust (CA confirmed).');
    expect(flat).not.toContain('NOT a GST tax invoice');
  });

  it('says it is NOT a GST tax invoice for the offering', async () => {
    const text = pdfText(await renderReceiptPdf(content(), { compress: false }));
    expect(text).toContain('NOT a GST tax invoice');
  });

  it('prints the sankalp names only when the devotee entered them', async () => {
    const without = pdfText(await renderReceiptPdf(content(), { compress: false }));
    expect(without).not.toContain('Sankalp');
    const withNames = pdfText(
      await renderReceiptPdf(content({ sankalpNames: 'Asha, Ravi and family' }), {
        compress: false,
      }),
    );
    expect(withNames).toContain('Sankalp names: Asha, Ravi and family');
  });

  it('omits the registration line and the devotee line when unknown', async () => {
    const text = pdfText(
      await renderReceiptPdf(content({ templeRegistrationNo: null, devoteeName: null }), {
        compress: false,
      }),
    );
    expect(text).not.toContain('Registration no');
    expect(text).not.toContain('Devotee:');
  });
});

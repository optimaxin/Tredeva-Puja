import { splitCredit, splitGst } from './gst.js';
import { renderInvoicePdf, type InvoiceContent } from './invoice-pdf.js';

/** Reads the text back from an UNCOMPRESSED pdfkit document: the hex strings of every `TJ` / `Tj` operator. */
export function pdfText(pdf: Buffer): string {
  const src = pdf.toString('latin1');
  const lines: string[] = [];
  for (const m of src.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj/g)) {
    const hexes = [...(m[1] ?? m[2] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => h[1]!);
    if (m[2]) hexes.push(m[2]);
    lines.push(Buffer.from(hexes.join(''), 'hex').toString('latin1'));
  }
  return lines.join('\n');
}

const content = (over: Partial<InvoiceContent> = {}): InvoiceContent => ({
  number: 'TP/2026-27/000123',
  issuedAt: new Date('2026-12-01T05:00:00Z'),
  seller: {
    legalName: 'Tredeva Test Pvt Ltd',
    gstin: '29ABCDE1234F1Z5',
    address: '1 Test Street, Bengaluru',
    state: 'Karnataka',
  },
  customerName: 'Asha Verma',
  placeOfSupply: 'Karnataka',
  bookingCode: 'TP-ABC234',
  pujaName: 'Satyanarayan Katha',
  scheduledFor: new Date('2026-12-03T04:30:00Z'),
  sacCode: '999799',
  gstBps: 1800,
  lines: [
    { label: 'Base price', amountPaise: 100_000 },
    { label: 'Urgency', amountPaise: 15_000 },
  ],
  totalPaise: 115_000,
  gst: splitGst({ taxablePaise: 97_458, gstPaise: 17_542 }, true),
  ...over,
});

describe('renderInvoicePdf', () => {
  it('produces a valid PDF with the invoice number as its title', async () => {
    const pdf = await renderInvoicePdf(content());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-6).toString()).toContain('%%EOF');
    // The Info dictionary holds the number as a plain string (readable by archive tools too).
    expect(pdf.includes(Buffer.from('(TP/2026-27/000123)'))).toBe(true);
    expect(pdf.length).toBeGreaterThan(1500);
  });

  it('prints the number, parties, SAC and totals with paise precision (intra-state: CGST + SGST)', async () => {
    const text = pdfText(await renderInvoicePdf(content(), { compress: false }));
    for (const expected of [
      'TAX INVOICE',
      'Invoice number: TP/2026-27/000123',
      'Invoice date: 2026-12-01',
      'Tredeva Test Pvt Ltd',
      'GSTIN: 29ABCDE1234F1Z5',
      'Billed to: Asha Verma',
      'Place of supply: Karnataka',
      'Booking: TP-ABC234',
      'Satyanarayan Katha',
      'SAC: 999799',
      'INR 1,000.00',
      'INR 150.00',
      'Taxable value',
      'INR 974.58',
      'CGST @ 9%',
      'SGST @ 9%',
      'INR 87.71',
      'Total payable (taxable value + GST)',
      'INR 1,150.00',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('IGST');
  });

  it('inter-state prints IGST and no CGST/SGST', async () => {
    const text = pdfText(
      await renderInvoicePdf(
        content({ gst: splitGst({ taxablePaise: 97_458, gstPaise: 17_542 }, false) }),
        { compress: false },
      ),
    );
    expect(text).toContain('IGST @ 18%');
    expect(text).toContain('INR 175.42');
    expect(text).not.toContain('CGST');
    expect(text).not.toContain('SGST');
  });

  it('formats lakhs the Indian way', async () => {
    const text = pdfText(
      await renderInvoicePdf(content({ totalPaise: 12_345_678 }), { compress: false }),
    );
    expect(text).toContain('INR 1,23,456.78');
  });
});

describe('renderInvoicePdf as a credit note', () => {
  const invoice = {
    taxablePaise: 97_458,
    gstPaise: 17_542,
    cgstPaise: 8_771,
    sgstPaise: 8_771,
    igstPaise: 0,
  };
  const credit = (over: Partial<InvoiceContent> = {}): InvoiceContent => {
    const split = splitCredit(invoice, 0, 57_500); // half of INR 1,150.00
    return content({
      kind: 'credit_note',
      number: 'TPCN/2026-27/000007',
      issuedAt: new Date('2026-12-05T05:00:00Z'),
      against: { number: 'TP/2026-27/000123', issuedAt: new Date('2026-12-01T05:00:00Z') },
      lines: [{ label: 'Refund against invoice TP/2026-27/000123', amountPaise: 57_500 }],
      totalPaise: 57_500,
      gst: split,
      ...over,
    });
  };

  it('is titled CREDIT NOTE, references the original invoice number and date, and carries the proportional split', async () => {
    const pdf = await renderInvoicePdf(credit(), { compress: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.includes(Buffer.from('(TPCN/2026-27/000007)'))).toBe(true);
    const text = pdfText(pdf);
    for (const expected of [
      'CREDIT NOTE',
      'Credit note number: TPCN/2026-27/000007',
      'Date: 2026-12-05',
      'Against invoice: TP/2026-27/000123 dated 2026-12-01',
      'Tredeva Test Pvt Ltd',
      'GSTIN: 29ABCDE1234F1Z5',
      'Booking: TP-ABC234',
      'Taxable value',
      'INR 487.29',
      'CGST @ 9%',
      'SGST @ 9%',
      'INR 43.86',
      'Total credited (taxable value + GST)',
      'INR 575.00',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('TAX INVOICE');
    expect(text).not.toContain('IGST');
  });

  it('inter-state credit notes print IGST only', async () => {
    const inter = { ...invoice, cgstPaise: 0, sgstPaise: 0, igstPaise: 17_542 };
    const text = pdfText(
      await renderInvoicePdf(credit({ gst: splitCredit(inter, 0, 57_500) }), { compress: false }),
    );
    expect(text).toContain('IGST @ 18%');
    expect(text).not.toContain('CGST');
  });
});

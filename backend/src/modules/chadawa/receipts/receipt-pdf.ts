import PDFDocument from 'pdfkit';
import { formatInr, formatIst } from '../../bookings/email/booking-emails.js';
import { DEFAULT_RECEIPT_TAX_NOTE } from '../config.js';

export interface ReceiptContent {
  number: string;
  issuedAt: Date;
  /** The temple, at the top: the receipt is in ITS name. */
  templeLegalName: string;
  templeRegistrationNo: string | null;
  /** The booking reference (`TC-XXXXXX`). */
  reference: string;
  devoteeName: string | null;
  offeringName: string;
  /** Only printed when the devotee entered it. */
  sankalpNames: string | null;
  offeringPaise: number;
  feePaise: number;
  feeGstPaise: number;
  totalPaise: number;
  /** The payment gateway's payment id (the devotee's payment reference). */
  paymentReference: string;
  paidAt: Date;
  /** Admin-editable tax wording (chadawa_config.receiptTaxNote). Falls back to DEFAULT_RECEIPT_TAX_NOTE. */
  taxNote?: string;
}

export interface ReceiptRenderOptions {
  /** Uncompressed streams: only for tests that read the text back. */
  compress?: boolean;
}

const inr = (paise: number) => `INR ${formatInr(paise)}`;

function row(doc: PDFKit.PDFDocument, label: string, value: string, bold = false): void {
  const y = doc.y;
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
  doc.text(label, 50, y, { width: 340 });
  doc.text(value, 400, y, { width: 145, align: 'right' });
  doc.moveDown(0.4);
}

/**
 * English-only "Offering receipt" in the temple's name (docs/PHASE7_CONTRACT.md, decision 7). Trideva appears only as the
 * facilitator. The offering and the convenience fee are separate lines; the receipt says it is NOT a GST invoice for the
 * offering (open CA question). Amounts are integer paise printed with paise precision ("INR 1,000.00"). The sankalp
 * names are printed only when the devotee entered them.
 */
export function renderReceiptPdf(
  c: ReceiptContent,
  opts: ReceiptRenderOptions = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      compress: opts.compress ?? true,
      info: { Title: c.number, Author: c.templeLegalName, Subject: `Offering receipt ${c.number}` },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // The temple first.
    doc.font('Helvetica-Bold').fontSize(16).text(c.templeLegalName);
    if (c.templeRegistrationNo) {
      doc.font('Helvetica').fontSize(10).text(`Registration no: ${c.templeRegistrationNo}`);
    }
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(14).text('Offering receipt');
    doc.moveDown(0.3).font('Helvetica').fontSize(9);
    doc.text(`Collected via Trideva Puja on behalf of ${c.templeLegalName}`);
    doc.moveDown();
    doc.fontSize(10);
    doc.text(`Receipt number: ${c.number}`);
    doc.text(`Date: ${formatIst(c.issuedAt)}`);
    doc.text(`Booking reference: ${c.reference}`);
    if (c.devoteeName) doc.text(`Devotee: ${c.devoteeName}`);
    if (c.sankalpNames) doc.text(`Sankalp names: ${c.sankalpNames}`);
    doc.text(`Paid on: ${formatIst(c.paidAt)}`);
    doc.text(`Payment reference: ${c.paymentReference}`);
    doc.moveDown();
    doc.font('Helvetica-Bold').text(c.offeringName);
    doc.moveDown(0.3);
    row(doc, `Offering to ${c.templeLegalName}`, inr(c.offeringPaise));
    // GST wording follows what was actually charged on THIS offering (fee_gst_paise), never a blanket claim.
    row(
      doc,
      c.feeGstPaise > 0
        ? `Convenience fee (Trideva Puja, inclusive of GST ${inr(c.feeGstPaise)})`
        : 'Convenience fee (Trideva Puja)',
      inr(c.feePaise),
    );
    doc.moveDown(0.3);
    row(doc, 'Total paid', inr(c.totalPaise), true);
    doc.moveDown();
    doc
      .font('Helvetica')
      .fontSize(8)
      .text(
        'The whole offering is transferred to the temple. The convenience fee is retained by Trideva Puja for the service. ' +
          (c.taxNote ?? DEFAULT_RECEIPT_TAX_NOTE),
      );
    doc.end();
  });
}

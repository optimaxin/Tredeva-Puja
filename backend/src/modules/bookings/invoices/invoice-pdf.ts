import PDFDocument from 'pdfkit';
import { formatInr, formatIst } from '../email/booking-emails.js';
import { istParts } from '../ist.js';
import type { GstSplit } from './gst.js';

/** Set on a credit note: the invoice it corrects. */
export interface AgainstInvoice {
  number: string;
  issuedAt: Date;
}

export interface InvoiceContent {
  /** Default `invoice`. A `credit_note` is titled "CREDIT NOTE" and must carry `against`. */
  kind?: 'invoice' | 'credit_note';
  against?: AgainstInvoice;
  number: string;
  issuedAt: Date;
  seller: { legalName: string; gstin: string; address: string; state: string };
  customerName: string;
  placeOfSupply: string;
  bookingCode: string;
  pujaName: string;
  scheduledFor: Date;
  sacCode: string;
  gstBps: number;
  lines: { label: string; amountPaise: number }[];
  totalPaise: number;
  gst: GstSplit;
}

export interface RenderOptions {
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

const TITLES = {
  invoice: { head: 'TAX INVOICE', subject: 'Tax invoice', numberLabel: 'Invoice number' },
  credit_note: { head: 'CREDIT NOTE', subject: 'Credit note', numberLabel: 'Credit note number' },
} as const;

/**
 * English-only GST tax invoice or credit note (same layout, so a credit note mirrors the invoice it corrects). Amounts are
 * integer paise formatted with paise precision ("INR 1,000.00").
 */
export function renderInvoicePdf(c: InvoiceContent, opts: RenderOptions = {}): Promise<Buffer> {
  const title = TITLES[c.kind ?? 'invoice'];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      compress: opts.compress ?? true,
      info: {
        Title: c.number,
        Author: c.seller.legalName,
        Subject: `${title.subject} ${c.number}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(16).text(title.head);
    doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).text(c.seller.legalName);
    doc.font('Helvetica').fontSize(9).text(c.seller.address);
    doc.text(`GSTIN: ${c.seller.gstin}   State: ${c.seller.state}`);
    doc.moveDown();
    doc.fontSize(10);
    doc.text(`${title.numberLabel}: ${c.number}`);
    doc.text(`${c.kind === 'credit_note' ? 'Date' : 'Invoice date'}: ${istParts(c.issuedAt).date}`);
    if (c.against) {
      doc.text(`Against invoice: ${c.against.number} dated ${istParts(c.against.issuedAt).date}`);
    }
    doc.text(`Booking: ${c.bookingCode}`);
    doc.text(`Billed to: ${c.customerName}`);
    doc.text(`Place of supply: ${c.placeOfSupply}`);
    doc.moveDown();
    doc.font('Helvetica-Bold').text(`${c.pujaName}`);
    doc.font('Helvetica').text(`Scheduled: ${formatIst(c.scheduledFor)}   SAC: ${c.sacCode}`);
    doc.moveDown();

    for (const l of c.lines) row(doc, l.label, inr(l.amountPaise));
    doc.moveDown(0.5);
    row(doc, 'Taxable value', inr(c.gst.taxablePaise));
    const half = c.gstBps / 200;
    if (c.gst.supply === 'intra') {
      row(doc, `CGST @ ${half}%`, inr(c.gst.cgstPaise));
      row(doc, `SGST @ ${half}%`, inr(c.gst.sgstPaise));
    } else {
      row(doc, `IGST @ ${c.gstBps / 100}%`, inr(c.gst.igstPaise));
    }
    const credit = c.kind === 'credit_note';
    row(
      doc,
      credit ? 'Total credited (taxable value + GST)' : 'Total payable (taxable value + GST)',
      inr(c.totalPaise),
      true,
    );
    doc.moveDown();
    doc
      .font('Helvetica')
      .fontSize(8)
      .text(
        credit
          ? 'This credit note reduces the taxable value and tax of the invoice named above. It is a computer generated document.'
          : 'GST is charged in addition to the price of the service, so the total is the taxable value plus GST. This is a computer generated invoice.',
      );
    doc.end();
  });
}

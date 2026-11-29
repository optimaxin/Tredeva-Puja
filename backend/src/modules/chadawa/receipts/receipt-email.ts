import { formatInr } from '../../bookings/email/booking-emails.js';

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The receipt e-mail: English and Hindi (the Hindi is a first draft and needs native review), holding only the reference,
 * the temple's legal name, the amounts and the receipt number. The PDF is attached.
 */
export function receiptEmail(c: {
  reference: string;
  receiptNumber: string;
  templeLegalName: string;
  offeringPaise: number;
  totalPaise: number;
}): { subject: string; text: string; html: string } {
  const en = [
    `Thank you for your offering to ${c.templeLegalName}.`,
    `Reference ${c.reference}. Offering INR ${formatInr(c.offeringPaise)}, total paid INR ${formatInr(c.totalPaise)}.`,
    `Your offering receipt ${c.receiptNumber} is attached.`,
  ];
  const hi = [
    `${c.templeLegalName} को आपके चढ़ावे के लिए धन्यवाद।`,
    `संदर्भ ${c.reference}। चढ़ावा INR ${formatInr(c.offeringPaise)}, कुल भुगतान INR ${formatInr(c.totalPaise)}।`,
    `आपकी चढ़ावा रसीद ${c.receiptNumber} संलग्न है।`,
  ];
  const lines = [...en, '', ...hi, '', 'Tredeva Puja'];
  return {
    subject: `Offering receipt ${c.receiptNumber} / चढ़ावा रसीद`,
    text: lines.join('\n'),
    html: `<div>${lines.map((l) => (l ? `<p>${esc(l)}</p>` : '')).join('')}</div>`,
  };
}

import { istParts } from '../ist.js';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** `1,00,000.00`: Indian digit grouping, always two decimals, from integer paise. */
export function formatInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(paise));
  const rupees = String(Math.floor(abs / 100));
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${sign}${grouped}.${String(abs % 100).padStart(2, '0')}`;
}

/** "03 Dec 2026, 10:00 IST" */
export function formatIst(instant: Date): string {
  const p = istParts(instant);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const month = months[Number(p.date.slice(5, 7)) - 1];
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${p.date.slice(8, 10)} ${month} ${p.date.slice(0, 4)}, ${hh}:${mm} IST`;
}

/** Every email says the same thing in English and Hindi (the Hindi is a first draft: needs native review). */
function render(subject: string, en: string[], hi: string[]): RenderedEmail {
  const lines = [...en, '', ...hi, '', 'Tredeva Puja'];
  return {
    subject,
    text: lines.join('\n'),
    html: `<div>${lines.map((l) => (l ? `<p>${esc(l)}</p>` : '')).join('')}</div>`,
  };
}

export const bookingConfirmedEmail = (b: {
  code: string;
  pujaName: string;
  pujaNameHi: string;
  scheduledFor: Date;
}): RenderedEmail =>
  render(
    `Booking confirmed: ${b.code}`,
    [
      `Your booking ${b.code} for ${b.pujaName} on ${formatIst(b.scheduledFor)} is confirmed.`,
      'We will assign a pandit and keep you posted.',
    ],
    [
      `आपकी बुकिंग ${b.code} (${b.pujaNameHi}, ${formatIst(b.scheduledFor)}) पक्की हो गई है।`,
      'हम जल्द ही पंडित जी आवंटित करेंगे और आपको सूचित करेंगे।',
    ],
  );

export const refundProcessedEmail = (b: { code: string; amountPaise: number }): RenderedEmail =>
  render(
    `Refund processed: ${b.code}`,
    [
      `Your refund of INR ${formatInr(b.amountPaise)} for booking ${b.code} has been processed.`,
      'It reaches your original payment method in a few working days.',
    ],
    [
      `बुकिंग ${b.code} का INR ${formatInr(b.amountPaise)} का रिफ़ंड प्रोसेस कर दिया गया है।`,
      'यह राशि कुछ कार्य-दिवसों में आपके मूल भुगतान माध्यम में पहुँच जाएगी।',
    ],
  );

export const invoiceEmail = (b: { code: string; invoiceNumber: string }): RenderedEmail =>
  render(
    `Your invoice ${b.invoiceNumber}`,
    [`The GST invoice ${b.invoiceNumber} for booking ${b.code} is attached.`],
    [`बुकिंग ${b.code} का GST इनवॉइस ${b.invoiceNumber} संलग्न है।`],
  );

export const creditNoteEmail = (b: {
  code: string;
  creditNoteNumber: string;
  invoiceNumber: string;
  amountPaise: number;
}): RenderedEmail =>
  render(
    `Your credit note ${b.creditNoteNumber}`,
    [
      `The GST credit note ${b.creditNoteNumber} for INR ${formatInr(b.amountPaise)} against invoice ${b.invoiceNumber} (booking ${b.code}) is attached.`,
    ],
    [
      `बुकिंग ${b.code} के इनवॉइस ${b.invoiceNumber} के विरुद्ध INR ${formatInr(b.amountPaise)} का GST क्रेडिट नोट ${b.creditNoteNumber} संलग्न है।`,
    ],
  );

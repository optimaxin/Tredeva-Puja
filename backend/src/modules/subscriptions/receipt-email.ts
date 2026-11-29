import { formatInr, formatIst } from '../bookings/email/booking-emails.js';

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The line every subscription receipt carries (decision 13): GST/invoicing for subscriptions is a CA decision that is NOT
 * built, so the message must never read like a tax invoice. Same pattern as the Phase 7 `receiptTaxNote`; exported so a test
 * can pin the wording. No invoice number is ever consumed for a subscription.
 */
export const SUBSCRIPTION_RECEIPT_NOTE_EN = 'This is a payment receipt, not a tax invoice.';
export const SUBSCRIPTION_RECEIPT_NOTE_HI = 'यह भुगतान की रसीद है, कर चालान (टैक्स इनवॉइस) नहीं।';

/**
 * The payment receipt e-mail: English and Hindi (the Hindi is a first draft and needs native review), holding only the plan,
 * the amount, the date and the paid period. No attachment and no invoice number.
 */
export function subscriptionReceiptEmail(c: {
  planName: string;
  amountPaise: number;
  paidAt: Date;
  periodEnd: Date | null;
}): { subject: string; text: string; html: string } {
  const through = c.periodEnd ? ` Your access runs until ${formatIst(c.periodEnd)}.` : '';
  const throughHi = c.periodEnd ? ` आपकी सदस्यता ${formatIst(c.periodEnd)} तक चलेगी।` : '';
  const en = [
    `Thank you for subscribing to ${c.planName}.`,
    `We received INR ${formatInr(c.amountPaise)} on ${formatIst(c.paidAt)}.${through}`,
    SUBSCRIPTION_RECEIPT_NOTE_EN,
  ];
  const hi = [
    `${c.planName} की सदस्यता के लिए धन्यवाद।`,
    `हमें ${formatIst(c.paidAt)} को INR ${formatInr(c.amountPaise)} प्राप्त हुए।${throughHi}`,
    SUBSCRIPTION_RECEIPT_NOTE_HI,
  ];
  const lines = [...en, '', ...hi, '', 'Tredeva Puja'];
  return {
    subject: 'Payment receipt (not a tax invoice) / भुगतान रसीद',
    text: lines.join('\n'),
    html: `<div>${lines.map((l) => (l ? `<p>${esc(l)}</p>` : '')).join('')}</div>`,
  };
}

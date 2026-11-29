import type { RequestKind } from '../../db/schema/temple-portal.js';

/** Request kind names, English and Hindi (the Hindi is a first draft and needs native review). */
export const KIND_LABEL: Record<RequestKind, { en: string; hi: string }> = {
  offering_create: { en: 'new offering', hi: 'नया चढ़ावा' },
  offering_change_amount: { en: 'offering amount change', hi: 'चढ़ावे की राशि में बदलाव' },
  puja_create: { en: 'new puja', hi: 'नई पूजा' },
  puja_change_price: { en: 'puja price change', hi: 'पूजा के मूल्य में बदलाव' },
  slot_cancel: { en: 'slot cancellation', hi: 'स्लॉट रद्द करना' },
  profile_change: { en: 'temple profile change', hi: 'मंदिर प्रोफ़ाइल में बदलाव' },
};

export interface DecidedEmailInput {
  displayName: string | null;
  templeName: string;
  kind: RequestKind;
  status: 'approved' | 'rejected';
  note: string | null;
}

/**
 * The "your request was decided" e-mail: plain text only (no HTML, no tracking, no links), English then Hindi (the Hindi is
 * a first draft and needs native review). It never carries credentials: those are handed over by an admin, on screen.
 */
export function requestDecidedEmail(i: DecidedEmailInput): { subject: string; text: string } {
  const label = KIND_LABEL[i.kind];
  const approved = i.status === 'approved';
  const hello = i.displayName ? `Namaste ${i.displayName},` : 'Namaste,';
  const helloHi = i.displayName ? `नमस्ते ${i.displayName},` : 'नमस्ते,';
  const en = [
    hello,
    approved
      ? `Your request for ${label.en} at ${i.templeName} was approved and has been applied.`
      : `Your request for ${label.en} at ${i.templeName} was not approved.`,
    ...(i.note ? [`Note from Tredeva Puja: ${i.note}`] : []),
    'You can see the request in your temple portal.',
  ];
  const hi = [
    helloHi,
    approved
      ? `${i.templeName} के लिए आपका अनुरोध (${label.hi}) स्वीकार कर लिया गया है और लागू हो गया है।`
      : `${i.templeName} के लिए आपका अनुरोध (${label.hi}) स्वीकार नहीं किया गया।`,
    ...(i.note ? [`Tredeva Puja की ओर से टिप्पणी: ${i.note}`] : []),
    'आप अनुरोध को अपने मंदिर पोर्टल में देख सकते हैं।',
  ];
  return {
    subject: approved
      ? `Request approved / अनुरोध स्वीकृत: ${label.en}`
      : `Request not approved / अनुरोध अस्वीकृत: ${label.en}`,
    text: [...en, '', ...hi, '', 'Tredeva Puja'].join('\n'),
  };
}

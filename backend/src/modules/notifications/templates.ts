import type { Locale } from '../../db/schema/enums.js';
import type { NotificationPriority } from '../../db/schema/dispatch.js';

/**
 * Notification templates live in code (docs/PHASE6_CONTRACT.md, decision 8): typed data, English + Hindi, one registry.
 * `notify(userId, 'name', data)` is checked against it at compile time, so an unknown template or wrong data is a
 * compile error. Slice 6b only CALLS `notify` with `chat_message`, `call_incoming` and `trust_flag_high`.
 *
 * Rules: no message body, OTP, phone number or street address ever goes into `data` or the rendered text (push and
 * email travel through third parties). The Hindi copy is a first draft and needs native review.
 */
export interface RenderedMessage {
  title: string;
  body: string;
}

export interface TemplateDef<D extends object> {
  /** Default channel routing (the caller may override per call). */
  priority: NotificationPriority;
  render(data: D, locale: Locale): RenderedMessage;
}

const def = <D extends object>(d: TemplateDef<D>): TemplateDef<D> => d;

interface PujaWhen {
  bookingId: string;
  code: string;
  pujaNameEn: string;
  pujaNameHi: string;
  /** ISO instant. */
  scheduledFor: string;
}
export interface OfferNewData extends PujaWhen {
  offerId: string;
  city: string | null;
  expiresAt: string;
}
export interface BookingAssignedData extends PujaWhen {
  audience: 'customer' | 'pandit';
  panditFirstName: string | null;
}
export interface BookingRefData {
  bookingId: string;
  code: string;
}
export interface PanditProgressData extends BookingRefData {
  panditFirstName: string | null;
}
export interface DispatchManualData extends BookingRefData {
  scheduledFor: string;
  reason: 'no_candidates' | 'exhausted' | 'unassigned';
}
export interface ChatMessageData extends BookingRefData {
  fromRole: 'customer' | 'pandit';
}
export interface TrustFlagHighData extends BookingRefData {
  flagId: string | null;
}
/** Phase 9c: a penalty was approved against the pandit. The reason text is shown on the account page, never here. */
export interface PanditPenaltyData {
  penaltyId: string;
  kind: 'warning' | 'suspension' | 'deactivation';
  deductionPaise: number;
}

export interface TempleBookingConfirmedData {
  bookingId: string;
  /** TB-XXXXXX */
  reference: string;
  templeNameEn: string;
  templeNameHi: string;
  pujaNameEn: string;
  pujaNameHi: string;
  /** ISO instant the slot starts. */
  startsAt: string;
  viewingMode: 'live' | 'in_person' | 'recording';
}

export interface TempleRequestFiledData {
  requestId: string;
  templeNameEn: string;
  templeNameHi: string;
  /** What the temple asks for, e.g. "offering amount change" / "चढ़ावे की राशि में बदलाव". */
  kindEn: string;
  kindHi: string;
}

/** Slice 9d: a pandit reached a milestone tier. */
export interface PanditMilestoneData {
  tierNameEn: string;
  tierNameHi: string;
  threshold: number;
  /** 0 when the tier carries no bonus (the copy then does not mention one). */
  bonusPaise: number;
}

/** IST wall clock, e.g. "3 Dec, 10:00 am". */
export function formatWhen(iso: string, locale: Locale): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

const puja = (d: { pujaNameEn: string; pujaNameHi: string }, l: Locale) =>
  l === 'hi' ? d.pujaNameHi : d.pujaNameEn;
const who = (name: string | null, l: Locale) => name ?? (l === 'hi' ? 'आपके पंडित' : 'Your pandit');

export const TEMPLATES = {
  offer_new: def<OfferNewData>({
    priority: 'urgent',
    render: (d, l) => ({
      title: l === 'hi' ? 'नया पूजा अनुरोध' : 'New puja request',
      body:
        l === 'hi'
          ? `${puja(d, l)}, ${formatWhen(d.scheduledFor, l)}${d.city ? `, ${d.city}` : ''}। 60 सेकंड में स्वीकार करें।`
          : `${puja(d, l)}, ${formatWhen(d.scheduledFor, l)}${d.city ? `, ${d.city}` : ''}. Accept within 60 seconds.`,
    }),
  }),
  booking_assigned: def<BookingAssignedData>({
    priority: 'urgent',
    render: (d, l) =>
      d.audience === 'pandit'
        ? {
            title: l === 'hi' ? 'आपको बुकिंग मिली' : 'A booking was assigned to you',
            body:
              l === 'hi'
                ? `${d.code}: ${puja(d, l)}, ${formatWhen(d.scheduledFor, l)}।`
                : `${d.code}: ${puja(d, l)}, ${formatWhen(d.scheduledFor, l)}.`,
          }
        : {
            title: l === 'hi' ? 'पंडित जी तय हो गए' : 'Your pandit is confirmed',
            body:
              l === 'hi'
                ? `${who(d.panditFirstName, l)} ${d.code} (${puja(d, l)}, ${formatWhen(d.scheduledFor, l)}) के लिए आएंगे।`
                : `${who(d.panditFirstName, l)} will conduct ${d.code} (${puja(d, l)}, ${formatWhen(d.scheduledFor, l)}).`,
          },
  }),
  otp_ready: def<BookingRefData>({
    priority: 'urgent',
    render: (d, l) => ({
      title: l === 'hi' ? 'आपका द्वार OTP तैयार है' : 'Your door OTP is ready',
      body:
        l === 'hi'
          ? `${d.code}: पंडित जी के आने पर उन्हें OTP बताएं। इसे बुकिंग पेज पर देखें।`
          : `${d.code}: share the OTP with your pandit when they arrive. See it on your booking page.`,
    }),
  }),
  pandit_en_route: def<PanditProgressData>({
    priority: 'urgent',
    render: (d, l) => ({
      title: l === 'hi' ? 'पंडित जी निकल चुके हैं' : 'Your pandit is on the way',
      body:
        l === 'hi'
          ? `${who(d.panditFirstName, l)} ${d.code} के लिए रवाना हो गए हैं।`
          : `${who(d.panditFirstName, l)} has left for ${d.code}.`,
    }),
  }),
  pandit_arrived: def<PanditProgressData>({
    priority: 'urgent',
    render: (d, l) => ({
      title: l === 'hi' ? 'पंडित जी पहुँच गए' : 'Your pandit has arrived',
      body:
        l === 'hi'
          ? `${who(d.panditFirstName, l)} पहुँच गए हैं। शुरू करने के लिए OTP बताएं (${d.code})।`
          : `${who(d.panditFirstName, l)} has arrived. Share the OTP to begin (${d.code}).`,
    }),
  }),
  booking_started: def<BookingRefData>({
    priority: 'normal',
    render: (d, l) => ({
      title: l === 'hi' ? 'पूजा शुरू हो गई' : 'Your puja has started',
      body: l === 'hi' ? `${d.code} की पूजा शुरू हो गई है।` : `The puja for ${d.code} has started.`,
    }),
  }),
  // Slice 9a: two hours after completion, and one reminder after three days. Hindi is a model-drafted first version.
  review_request: def<BookingRefData>({
    priority: 'normal',
    render: (d, l) => ({
      title: l === 'hi' ? 'अपनी पूजा के बारे में बताइए' : 'How was your puja?',
      body:
        l === 'hi'
          ? `${d.code} की पूजा कैसी रही? एक छोटी समीक्षा लिखिए और अंक पाइए।`
          : `How did the puja for ${d.code} go? Leave a short review and earn points.`,
    }),
  }),
  review_reminder: def<BookingRefData>({
    priority: 'low',
    render: (d, l) => ({
      title: l === 'hi' ? 'समीक्षा लिखना न भूलें' : 'Your review is still welcome',
      body:
        l === 'hi'
          ? `${d.code} की पूजा की समीक्षा लिखने का समय अभी बाकी है।`
          : `You can still review the puja for ${d.code}.`,
    }),
  }),
  booking_completed: def<BookingRefData>({
    priority: 'normal',
    render: (d, l) => ({
      title: l === 'hi' ? 'पूजा संपन्न हुई' : 'Your puja is complete',
      body:
        l === 'hi'
          ? `${d.code} की पूजा संपन्न हुई। धन्यवाद!`
          : `The puja for ${d.code} is complete. Thank you!`,
    }),
  }),
  dispatch_manual_needed: def<DispatchManualData>({
    priority: 'normal',
    render: (d, l) => {
      const why: Record<DispatchManualData['reason'], [string, string]> = {
        no_candidates: ['no pandit is available', 'कोई पंडित उपलब्ध नहीं'],
        exhausted: ['no pandit accepted', 'किसी पंडित ने स्वीकार नहीं किया'],
        unassigned: ['the pandit was un-assigned and nobody is available', 'पंडित हटाए गए, कोई उपलब्ध नहीं'],
      };
      const [en, hi] = why[d.reason];
      return {
        title: l === 'hi' ? 'मैन्युअल असाइन चाहिए' : 'Manual assignment needed',
        body:
          l === 'hi'
            ? `${d.code} (${formatWhen(d.scheduledFor, l)}): ${hi}।`
            : `${d.code} (${formatWhen(d.scheduledFor, l)}): ${en}.`,
      };
    },
  }),
  // ---- called by slice 6b (chat, calls, trust); the text never contains the message itself
  chat_message: def<ChatMessageData>({
    priority: 'normal',
    render: (d, l) => ({
      title: l === 'hi' ? 'नया संदेश' : 'New message',
      body:
        l === 'hi'
          ? `${d.code}: ${d.fromRole === 'pandit' ? 'पंडित जी' : 'यजमान'} ने संदेश भेजा।`
          : `${d.code}: you have a new message from the ${d.fromRole}.`,
    }),
  }),
  call_incoming: def<ChatMessageData>({
    priority: 'urgent',
    render: (d, l) => ({
      title: l === 'hi' ? 'इनकमिंग कॉल' : 'Incoming call',
      body:
        l === 'hi'
          ? `${d.code}: ${d.fromRole === 'pandit' ? 'पंडित जी' : 'यजमान'} आपको कॉल कर रहे हैं।`
          : `${d.code}: the ${d.fromRole} is calling you in the app.`,
    }),
  }),
  // ---- slice 7b: never contains the stream link (it is shown only inside the booking page, inside the window)
  temple_booking_confirmed: def<TempleBookingConfirmedData>({
    priority: 'normal',
    render: (d, l) => {
      const when = formatWhen(d.startsAt, l);
      const mode: Record<TempleBookingConfirmedData['viewingMode'], [string, string]> = {
        live: ['watch live', 'लाइव देखें'],
        in_person: ['attend in person', 'मंदिर में उपस्थित रहें'],
        recording: ['watch the recording', 'रिकॉर्डिंग देखें'],
      };
      const [en, hi] = mode[d.viewingMode];
      return l === 'hi'
        ? {
            title: 'मंदिर पूजा की बुकिंग पक्की',
            body: `${d.reference}: ${d.pujaNameHi}, ${d.templeNameHi}, ${when}। ${hi}।`,
          }
        : {
            title: 'Temple puja booking confirmed',
            body: `${d.reference}: ${d.pujaNameEn} at ${d.templeNameEn}, ${when}. You will ${en}.`,
          };
    },
  }),
  // ---- temple portal: for the admins (`temples.manage`); never contains the temple's reason text
  temple_request_filed: def<TempleRequestFiledData>({
    priority: 'normal',
    render: (d, l) =>
      l === 'hi'
        ? {
            title: 'मंदिर का नया अनुरोध',
            body: `${d.templeNameHi}: ${d.kindHi}। एडमिन में अनुरोध देखें।`,
          }
        : {
            title: 'New temple request',
            body: `${d.templeNameEn}: ${d.kindEn}. Review it in the admin requests inbox.`,
          },
  }),
  // Hindi copy is model-drafted and needs native review.
  pandit_milestone: def<PanditMilestoneData>({
    priority: 'normal',
    render: (d, l) => {
      const bonus = d.bonusPaise > 0 ? Math.floor(d.bonusPaise / 100) : 0;
      return l === 'hi'
        ? {
            title: `${d.tierNameHi} स्तर प्राप्त हुआ`,
            body: `बधाई! आपने ${d.threshold} पूजाएँ पूरी कीं।${bonus > 0 ? ` बोनस: ₹${bonus}।` : ''}`,
          }
        : {
            title: `You reached ${d.tierNameEn}`,
            body: `Congratulations! You completed ${d.threshold} pujas.${bonus > 0 ? ` Bonus: Rs ${bonus}.` : ''}`,
          };
    },
  }),
  trust_flag_high: def<TrustFlagHighData>({
    priority: 'normal',
    render: (d, l) => ({
      title: l === 'hi' ? 'ट्रस्ट फ़्लैग (उच्च)' : 'Trust flag (high)',
      body:
        l === 'hi'
          ? `${d.code}: बार-बार संपर्क साझा करने की कोशिश।`
          : `${d.code}: repeated attempts to share contact details.`,
    }),
  }),
  pandit_penalty: def<PanditPenaltyData>({
    priority: 'normal',
    render: (d, l) => {
      const rupees = d.deductionPaise > 0 ? ` ₹${(d.deductionPaise / 100).toLocaleString('en-IN')}` : '';
      const en = { warning: 'Warning issued', suspension: 'Account suspended', deactivation: 'Account deactivated' }[d.kind];
      const hi = { warning: 'चेतावनी जारी की गई', suspension: 'खाता निलंबित', deactivation: 'खाता निष्क्रिय' }[d.kind];
      return {
        title: l === 'hi' ? hi : en,
        body:
          l === 'hi'
            ? `आपके खाते पर कार्रवाई की गई है${rupees ? `, कटौती${rupees}` : ''}। कारण अपने खाते में देखें।`
            : `An action was taken on your account${rupees ? `, deduction${rupees}` : ''}. See the reason in your account.`,
      };
    },
  }),
  // ---- slice 9e samagri: the pandit scanned the kit for the customer's booking
  samagri_kit_collected: def<BookingRefData>({
    priority: 'normal',
    render: (d, l) => ({
      title: l === 'hi' ? 'सामग्री किट ले लिया गया' : 'Samagri kit collected',
      body:
        l === 'hi'
          ? `${d.code}: पंडित जी ने आपकी पूजा का सामग्री किट ले लिया है।`
          : `${d.code}: your pandit has collected the samagri kit for your puja.`,
    }),
  }),
} as const;

export type TemplateName = keyof typeof TEMPLATES;
export type TemplateData<N extends TemplateName> = Parameters<(typeof TEMPLATES)[N]['render']>[0];

export const isTemplateName = (v: string): v is TemplateName => v in TEMPLATES;

/** Renders a stored notification (name and data come from the database, so they are checked at run time). */
export function renderStored(
  template: string,
  data: Record<string, unknown>,
  locale: Locale,
): RenderedMessage {
  if (!isTemplateName(template)) {
    return { title: locale === 'hi' ? 'सूचना' : 'Notification', body: '' };
  }
  const entry = TEMPLATES[template] as unknown as TemplateDef<object>;
  return entry.render(data, locale);
}

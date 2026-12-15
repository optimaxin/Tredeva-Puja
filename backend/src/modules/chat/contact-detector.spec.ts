import { detectContact, maskContact, MASK, type ContactCategory } from './contact-detector.js';

type Case = [text: string, flagged: boolean, category?: ContactCategory];

/** Golden suite: English, Hindi (Devanagari), Hinglish, digit words, and the false positives that must stay quiet. */
const POSITIVE: Case[] = [
  // --- mobile numbers, digits
  ['call me on 9876543210', true, 'phone'],
  ['my number is 98765 43210', true, 'phone'],
  ['9876543210', true, 'phone'],
  ['+91 98765 43210', true, 'phone'],
  ['+919876543210', true, 'phone'],
  ['0091-9876543210', true, 'phone'],
  ['919876543210', true, 'phone'],
  ['09876543210', true, 'phone'],
  ['98765-43210', true, 'phone'],
  ['98765.43210', true, 'phone'],
  ['(98765) 43210', true, 'phone'],
  ['98 76 54 32 10', true, 'phone'],
  ['9 8 7 6 5 4 3 2 1 0', true, 'phone'],
  ['9-8-7-6-5-4-3-2-1-0', true, 'phone'],
  ['mera no. 7000012345 hai', true, 'phone'],
  ['6123456789 pe aa jao', true, 'phone'],
  ['pincode 560001 9876543210', true, 'phone'],
  ['ring 8123456789, thanks', true, 'phone'],
  ['9876 543 210', true, 'phone'],
  // --- invisible separators used to dodge the detector
  ['9\u200b8\u200b7\u200b6\u200b5\u200b4\u200b3\u200b2\u200b1\u200b0', true, 'phone'],
  ['98765\u200d43210', true, 'phone'],
  ['9\u00ad8\u00ad7\u00ad6\u00ad5\u00ad4\u00ad3\u00ad2\u00ad1\u00ad0', true, 'phone'],
  // --- Devanagari / other numerals
  ['९८७६५४३२१०', true, 'phone'],
  ['मेरा नंबर ९८७६५ ४३२१०', true, 'phone'],
  ['９８７６５４３２１０', true, 'phone'],
  // --- digits as words
  ['nine eight seven six five four three two one zero', true, 'phone_words'],
  ['nine eight seven six five four three two', true, 'phone_words'],
  ['Nine Eight Seven Six Five Four Three Two One Zero', true, 'phone_words'],
  ['double nine eight seven six five four three two', true, 'phone_words'],
  ['triple eight seven six five four three two one', true, 'phone_words'],
  ['98765 four three two one zero', true],
  ['नौ आठ सात छह पांच चार तीन दो एक शून्य', true, 'phone_words'],
  ['नौ आठ सात छह पाँच चार तीन दो', true, 'phone_words'],
  ['nau aath saat chhe paanch char teen do ek shunya', true, 'phone_words'],
  ['nau aath saat chhe paanch char teen do', true, 'phone_words'],
  ['9 8 seven six five four three two one zero', true],
  // --- email / UPI / handles / links
  ['mail me at ramesh.sharma@gmail.com', true, 'email'],
  ['write to info@tredeva.in', true, 'email'],
  ['ramesh at gmail dot com', true, 'email'],
  ['ramesh(at)yahoo(dot)com', true, 'email'],
  ['pay on ramesh@okaxis', true, 'upi'],
  ['upi: asha.verma@ybl', true, 'upi'],
  ['send to 9876@paytm', true],
  ['my upi is sharma_ji@oksbi bhej do', true, 'upi'],
  ['follow me @ramesh_pandit', true, 'handle'],
  ['dm @pandit.ji.official', true, 'handle'],
  ['https://example.com/me', true, 'link'],
  ['visit www.mypujas.in', true, 'link'],
  // --- the door code
  ['otp is 4990', true, 'otp'],
  ['OTP 4990', true, 'otp'],
  ['my door code is 4 9 9 0', true, 'otp'],
  ['the code is 4990', true, 'otp'],
  ['ओटीपी 4990', true, 'otp'],
  ['my OTP is 4821', true, 'otp'],
  ['t.me/ramesh_pandit', true, 'link'],
  ['wa.me/919876543210', true],
  ['fb.me/ramesh', true, 'link'],
  ['instagram.com/pandit', true, 'link'],
  ['find me on instagram', true, 'social'],
  ['my insta is pandit_ji', true, 'social'],
  ['add me on telegram', true, 'social'],
  ['facebook pe milo', true],
  ['snapchat', true, 'social'],
  // --- phrases, English
  ['call me directly', true, 'phrase'],
  ['Call me directly please', true, 'phrase'],
  ['you can call me on this', true, 'phrase'],
  ['whatsapp', true, 'social'],
  ['WhatsApp me later', true, 'social'],
  ['lets talk off the app', true, 'phrase'],
  ['this is better outside the app', true, 'phrase'],
  ['give me your number', true, 'phrase'],
  ['share your phone number', true, 'phrase'],
  ['text me directly', true, 'phrase'],
  ['my number', true, 'phrase'],
  // --- phrases, Hinglish
  ['WhatsApp pe baat karte hain', true, 'social'],
  ['number de do', true, 'phrase'],
  ['number dedo yaar', true, 'phrase'],
  ['number bhej do', true, 'phrase'],
  ['number share karo', true, 'phrase'],
  ['mere number pe call karo', true, 'phrase'],
  ['mera number likh lo', true, 'phrase'],
  ['apna number batao', true, 'phrase'],
  ['direct baat kar lete hain', true, 'phrase'],
  ['seedhe baat karenge', true, 'phrase'],
  ['bahar milo to behtar hai', true, 'phrase'],
  ['app ke bahar baat karte hain', true, 'phrase'],
  ['watsapp pe aao', true, 'social'],
  // --- phrases, Devanagari
  ['व्हाट्सएप पर बात करो', true, 'social'],
  ['नंबर दे दो', true, 'phrase'],
  ['मेरा नंबर लिख लो', true, 'phrase'],
  ['सीधे बात करते हैं', true, 'phrase'],
  ['बाहर मिलो', true, 'phrase'],
  ['मेरे नंबर पर कॉल करो', true, 'phrase'],
];

const NEGATIVE: Case[] = [
  ['Please bring the samagri on time', false],
  ['Rs 1500 for 2 hours', false],
  ['the total is ₹ 5,100 including GST', false],
  ['pincode 560001', false],
  ['my pincode is 560001 and I live in Indiranagar', false],
  ['booking TP-ABC234 please check', false],
  ['9 baje aa jaunga', false],
  ['pandit ji 11 baje pahunch jayenge', false],
  ['15-08-2026', false],
  ['2026-12-03 10:30', false],
  ['see you on 03/12/2026 at 10:30', false],
  ['flat 402 tower 9, 560001', false],
  ['ek do teen char', false],
  ['what do you do for a living', false],
  ['I will bring 2 coconuts and 5 bananas', false],
  ['do ghante lagenge', false],
  ['aap kab aa rahe hain', false],
  ['ok, thank you pandit ji', false],
  ['Namaste, I am waiting at the gate', false],
  ['the puja needs 108 flowers', false],
  ['order id 20261203123456', false],
  ['invoice number 2026/27/000123', false],
  ['it costs 2,00,000 rupees', false],
  ['meet at 5 pm', false],
  ['my house number is 12 B', false],
  ['पंडित जी कब आएंगे', false],
  ['हम सुबह दस बजे तैयार रहेंगे', false],
  ['mujhe ek lota jal chahiye', false],
  ['road is blocked, I will be 10 minutes late', false],
  ['सात बजे तक पहुँच जाइए', false],
  ['Please bring the samagri list 1 to 12', false],
  ['', false],
  ['   ', false],
  ['😀🙏', false],
];

describe('contact detector (golden)', () => {
  it('has at least 80 golden cases', () => {
    expect(POSITIVE.length + NEGATIVE.length).toBeGreaterThanOrEqual(80);
  });

  it.each(POSITIVE)('flags: %s', (text, flagged, category) => {
    const v = detectContact(text);
    expect(v.flagged).toBe(flagged);
    if (category) expect(v.categories).toContain(category);
  });

  it.each(NEGATIVE)('stays quiet: %s', (text, flagged) => {
    const v = detectContact(text);
    expect(v.flagged).toBe(flagged);
    expect(v.spans).toEqual([]);
  });
});

describe('contact detector (masking)', () => {
  it('replaces only the matched spans by bullets', () => {
    const text = 'ok call me on 9876543210 tomorrow';
    const v = detectContact(text);
    const masked = maskContact(text, v.spans);
    expect(masked).not.toMatch(/9876543210/);
    expect(masked).toContain(MASK);
    expect(masked.startsWith('ok ')).toBe(true);
    expect(masked.endsWith(' tomorrow')).toBe(true);
  });

  it('merges overlapping matches into one mask', () => {
    const text = 'whatsapp 98765 43210';
    const masked = maskContact(text, detectContact(text).spans);
    expect(masked).toBe(`${MASK} ${MASK}`);
  });

  it('leaves clean text untouched', () => {
    expect(maskContact('see you at 9 baje', detectContact('see you at 9 baje').spans)).toBe(
      'see you at 9 baje',
    );
  });

  it('masks Devanagari digits in place', () => {
    const t = 'नंबर ९८७६५४३२१०';
    const masked = maskContact(t, detectContact(t).spans);
    expect(masked).not.toMatch(/[९८७६५४३२१०]{5}/);
  });

  it('never throws and reports categories only (no raw text)', () => {
    const v = detectContact('x'.repeat(5000) + ' 9876543210 ' + '9'.repeat(200));
    expect(v.flagged).toBe(true);
    expect(JSON.stringify(v.categories)).not.toMatch(/\d{5}/);
  });
});

describe('door code in chat', () => {
  it('masks the word and the digits after it, and leaves the rest', () => {
    const text = 'hello, otp is 4990 ok';
    const verdict = detectContact(text);
    expect(verdict.categories).toEqual(['otp']);
    expect(maskContact(text, verdict.spans)).toBe('hello, •••• ok');
  });
});

describe('the booking own door code', () => {
  it('flags the code on its own, with separators, and masks it', () => {
    for (const text of ['4990', 'it is 4990 ok', '4 9 9 0', '4-9-9-0']) {
      const verdict = detectContact(text, ['4990']);
      expect(verdict.categories, text).toEqual(['otp']);
      expect(maskContact(text, verdict.spans), text).toContain(MASK);
      expect(maskContact(text, verdict.spans), text).not.toMatch(/4\D*9\D*9\D*0/);
    }
  });

  it('does not flag other numbers, or the code inside a longer number', () => {
    for (const text of ['4991', '14990', '49900', 'room 402', 'at 4:99']) {
      expect(detectContact(text, ['4990']).flagged, text).toBe(false);
    }
  });

  it('does nothing with a secret that is not a plain number', () => {
    expect(detectContact('hello', ['abcd', '']).flagged).toBe(false);
  });
});

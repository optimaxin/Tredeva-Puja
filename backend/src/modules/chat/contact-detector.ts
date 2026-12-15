/**
 * Contact-sharing detector (docs/PHASE6_CONTRACT.md, decision 12). PURE: text in, verdict out, no I/O. It flags
 *  - Indian mobile numbers (10 digits starting 6-9; +91 / 0091 / 91 / 0 prefixes; digits split by spaces, dashes,
 *    dots, commas, brackets or across several words),
 *  - digits written as WORDS (English, Hindi in Latin and Devanagari, "double nine"), 8 or more in a row,
 *  - emails, UPI ids (`name@bank`), `@handles`, links and social platforms,
 *  - the door code / OTP ("otp is 4990", "door code 4990", "ओटीपी 4990"): it is for the pandit in person only, so
 *    the word and any digits that follow it are masked,
 *  - phrases ("call me directly", "number de do", "whatsapp pe", "bahar milo", "off the app" ...).
 * Known limits (documented, not bugs): letters used for digits ("98765O3210"), digits spelled letter by letter, and
 * languages other than English / Hindi / Hinglish.
 */
export type ContactCategory =
  'phone' | 'phone_words' | 'email' | 'upi' | 'handle' | 'link' | 'social' | 'phrase' | 'otp';

export interface Span {
  start: number;
  end: number;
}

export interface ContactVerdict {
  flagged: boolean;
  categories: ContactCategory[];
  spans: Span[];
}

export const MASK = '••••';

// ---------------------------------------------------------------------------------------------- digits
const NUMERAL_RANGES: [number, number][] = [
  [0x0966, 0x096f], // Devanagari
  [0x0660, 0x0669], // Arabic-Indic
  [0x06f0, 0x06f9], // Extended Arabic-Indic
  [0xff10, 0xff19], // Fullwidth
];

/** Maps non-ASCII decimal digits to ASCII 1:1 (all are single UTF-16 units, so indices stay aligned). */
function asciiDigits(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const range = NUMERAL_RANGES.find(([lo, hi]) => cp >= lo && cp <= hi);
    out += range ? String(cp - range[0]) : ch;
  }
  return out;
}

const DIGIT_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  shunya: 0,
  shoonya: 0,
  ek: 1,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  chhah: 6,
  chheh: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  शून्य: 0,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पांच: 5,
  पाँच: 5,
  छह: 6,
  छः: 6,
  छे: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
};
// "do" (two) and "sat"/"ath" are ordinary words too: they only count inside a run that is long enough anyway.
const AMBIGUOUS_WORDS: Record<string, number> = { do: 2, sat: 7, ath: 8 };
const MULTIPLIERS: Record<string, number> = { double: 2, dabal: 2, triple: 3, tripal: 3, तिगुना: 3 };

type Unit = { digits: string; start: number; end: number; word: boolean };
type Token = { text: string; start: number; end: number };

const TOKEN_RE = /\d+|[\p{L}\p{M}]+|\s+|[^\s\p{L}\p{M}\d]/gu;
/** Characters that may sit BETWEEN the digit units of one phone number (incl. invisible ones: zero-width, soft hyphen). */
const SEPARATOR_RE = /^[\s\-.,()_/|\u00ad\u200b-\u200f\u2060\ufeff]+$/;

function tokenize(text: string): Token[] {
  return [...text.matchAll(TOKEN_RE)].map((m) => ({
    text: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** Splits the text into runs of consecutive digit units (digit groups and digit words), separators allowed between. */
function digitRuns(text: string): Unit[][] {
  const runs: Unit[][] = [];
  let run: Unit[] = [];
  let multiplier = 1;
  const flush = () => {
    if (run.length > 0) runs.push(run);
    run = [];
    multiplier = 1;
  };
  for (const t of tokenize(text)) {
    const lower = t.text.toLowerCase();
    if (/^\d+$/.test(t.text)) {
      run.push({
        digits: t.text.repeat(t.text.length === 1 ? multiplier : 1),
        start: t.start,
        end: t.end,
        word: false,
      });
      multiplier = 1;
    } else if (lower in MULTIPLIERS) {
      multiplier = MULTIPLIERS[lower]!;
    } else if (lower in DIGIT_WORDS || lower in AMBIGUOUS_WORDS) {
      const d = DIGIT_WORDS[lower] ?? AMBIGUOUS_WORDS[lower]!;
      run.push({ digits: String(d).repeat(multiplier), start: t.start, end: t.end, word: true });
      multiplier = 1;
    } else if (!SEPARATOR_RE.test(t.text)) {
      flush();
    }
  }
  flush();
  return runs;
}

function isMobile(d: string): boolean {
  if (/^[6-9]\d{9}$/.test(d)) return true;
  if (/^0[6-9]\d{9}$/.test(d)) return true;
  if (/^91[6-9]\d{9}$/.test(d)) return true;
  return /^0091[6-9]\d{9}$/.test(d);
}

/** Slides over the units of one run: any consecutive units whose digits form a mobile number are a hit. */
function phoneHits(run: Unit[]): { span: Span; words: boolean }[] {
  const hits: { span: Span; words: boolean }[] = [];
  let s = 0;
  while (s < run.length) {
    let digits = '';
    let found = -1;
    for (let e = s; e < run.length && digits.length < 14; e++) {
      digits += run[e]!.digits;
      if (isMobile(digits)) {
        found = e;
        break;
      }
    }
    if (found < 0) {
      s++;
      continue;
    }
    const units = run.slice(s, found + 1);
    hits.push({
      span: { start: units[0]!.start, end: units[units.length - 1]!.end },
      words: units.some((u) => u.word),
    });
    s = found + 1;
  }
  return hits;
}

/** Unambiguous digit-word units only count towards the "8 or more digit words in a row" rule when they form a run. */
function wordRuns(run: Unit[]): Span[] {
  const spans: Span[] = [];
  let from = -1;
  const close = (to: number) => {
    if (from >= 0 && to - from + 1 >= 8) spans.push({ start: run[from]!.start, end: run[to]!.end });
    from = -1;
  };
  run.forEach((u, i) => {
    if (u.word) from = from < 0 ? i : from;
    else close(i - 1);
  });
  close(run.length - 1);
  return spans;
}

// ---------------------------------------------------------------------------------------------- patterns
const BANKS =
  'okaxis|oksbi|okhdfcbank|okicici|ybl|ibl|axl|paytm|apl|upi|sbi|icici|hdfcbank|axisbank|axb|pnb|boi|cnrb|fbl|kotak|idfcfirst|airtel|jio|freecharge|postbank|aubank|yesbank|rbl|dbs|federal';

const PATTERNS: { category: ContactCategory; re: RegExp }[] = [
  {
    // The door code is shown to the customer to say in person. The word, and the digits after it, are masked.
    category: 'otp',
    re: new RegExp(
      [
        String.raw`\b(?:o\.?t\.?p|door\s*(?:code|otp|pin)|verification\s+code|security\s+code|pin\s+code|my\s+code|the\s+code|code\s+is)\b(?:[^\d\n]{0,20}\d(?:[\s-]?\d){2,7})?`,
        '(?:ओ\\s?टी\\s?पी|दरवाज़े\\s?का\\s?कोड|डोर\\s?कोड|कोड\\s?है)(?:[^\\d\\n]{0,20}\\d(?:[\\s-]?\\d){2,7})?',
      ].join('|'),
      'giu',
    ),
  },
  {
    category: 'email',
    re: /[a-z0-9._%+-]+\s?@\s?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/giu,
  },
  {
    category: 'email',
    re: /\b[a-z0-9._+-]+\s*(?:\(at\)|\[at\]|\bat\b)\s*(?:gmail|yahoo|hotmail|outlook|rediffmail|proton(?:mail)?|icloud|live)\s*(?:\.|\(dot\)|\bdot\b)\s*(?:com|in|co\.in|net|org)\b/giu,
  },
  { category: 'upi', re: new RegExp(`\\b[a-z0-9._-]{2,}@(?:${BANKS})\\b`, 'giu') },
  { category: 'upi', re: /\b[a-z0-9._-]{2,}@[a-z]{2,12}\b(?!\.[a-z])/giu },
  { category: 'handle', re: /(?<![\w.@])@[a-z][a-z0-9_.]{2,29}/giu },
  { category: 'link', re: /\b(?:https?:\/\/|www\.)\S+/giu },
  {
    category: 'link',
    re: /\b(?:t\.me|wa\.me|fb\.me|bit\.ly|goo\.gl|tinyurl\.com|youtu\.be|instagram\.com|facebook\.com|telegram\.me)\b\S*/giu,
  },
  {
    category: 'social',
    re: /\b(?:insta(?:gram)?|telegram|facebook|snapchat|whats\s?app|watsapp|whatsap|wtsp|wa)\b|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|वॉट्सएप|व्हाट्स\s?अप|इंस्टाग्राम|टेलीग्राम/giu,
  },
  {
    category: 'phrase',
    re: new RegExp(
      [
        String.raw`\bcall\s+me\s+(?:directly|on|at)\b`,
        String.raw`\bcall\s+me\b(?=.{0,12}\b(?:number|no\.?)\b)`,
        String.raw`\b(?:text|message|msg|dm|contact|reach)\s+me\s+(?:directly|outside|privately|on)\b`,
        String.raw`\b(?:my|your)\s+(?:phone\s+|mobile\s+|contact\s+)?(?:number|no\.?|num)\b(?!\s+(?:of|is\s+(?:wrong|not)))`,
        String.raw`\b(?:give|send|share)\s+(?:me\s+)?(?:your|ur)\s+(?:phone|mobile|contact)?\s*(?:number|no\.?)\b`,
        String.raw`\boff\s+(?:the\s+)?app\b`,
        String.raw`\b(?:outside|out\s+of|bahar\s+(?:of|se)?)\s+(?:the\s+)?app\b`,
        String.raw`\bnumber\s+(?:de\s?do|dedo|de\s+dijiye|bhej\s?do|bhejo|share\s+kar(?:o|na)?|batao|bata\s+do|dijiye)\b`,
        String.raw`\b(?:mera|meri|mere|apna|aapka|aap\s+ka|tumhara)\s+(?:phone\s+|mobile\s+)?(?:number|no\.?|num)\b`,
        String.raw`\bmere\s+number\s+pe\b`,
        String.raw`\bdirect\s+(?:baat|call|contact|milte|milo)\b`,
        String.raw`\bseedhe\s+(?:baat|call|contact)\b`,
        String.raw`\bbahar\s+(?:milo|milte|baat|milna|aao|aana)\b`,
        String.raw`\bapp\s+ke\s+bahar\b`,
        String.raw`\bapp\s+se\s+bahar\b`,
        'नंबर\\s+(?:दे\\s?दो|दीजिए|भेज\\s?दो|बताओ|बता\\s?दो|शेयर)',
        '(?:मेरा|मेरे|मेरी|अपना|आपका)\\s+(?:फोन\\s+|मोबाइल\\s+)?(?:नंबर|नम्बर)',
        '(?:सीधे|डायरेक्ट)\\s+(?:बात|कॉल|संपर्क)',
        'बाहर\\s+(?:मिलो|मिलते|बात|मिलना|आओ)',
        'ऐप\\s+के\\s+बाहर',
      ].join('|'),
      'giu',
    ),
  },
];

// ---------------------------------------------------------------------------------------------- API
function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/**
 * Where one of the booking's own secret codes (its door OTP) appears as a number of its own, also with spaces or
 * dashes between its digits ("4990", "4 9 9 0"), so a bare code with no "otp" next to it is still caught.
 */
function secretSpans(norm: string, secrets: readonly string[]): Span[] {
  const spans: Span[] = [];
  for (const secret of secrets) {
    if (!/^\d{3,10}$/.test(secret)) continue;
    const re = new RegExp(`(?<!\\d)${[...secret].join('[\\s.-]?')}(?!\\d)`, 'g');
    for (const m of norm.matchAll(re)) spans.push({ start: m.index, end: m.index + m[0].length });
  }
  return spans;
}

/**
 * Runs every rule on `text`. Never throws for any string input. `secrets` are codes that must not appear in the
 * conversation (the booking's door OTP): a message containing one is flagged as `otp`.
 */
export function detectContact(text: string, secrets: readonly string[] = []): ContactVerdict {
  const norm = asciiDigits(text);
  const found: { category: ContactCategory; span: Span }[] = [];
  for (const run of digitRuns(norm)) {
    for (const hit of phoneHits(run)) {
      found.push({ category: hit.words ? 'phone_words' : 'phone', span: hit.span });
    }
    for (const span of wordRuns(run)) found.push({ category: 'phone_words', span });
  }
  for (const { category, re } of PATTERNS) {
    for (const m of norm.matchAll(re)) {
      found.push({ category, span: { start: m.index, end: m.index + m[0].length } });
    }
  }
  for (const span of secretSpans(norm, secrets)) found.push({ category: 'otp', span });
  const categories = [...new Set(found.map((f) => f.category))].sort();
  return { flagged: found.length > 0, categories, spans: mergeSpans(found.map((f) => f.span)) };
}

/** The text with every matched span replaced by `••••`. */
export function maskContact(text: string, spans: Span[]): string {
  let out = '';
  let at = 0;
  for (const s of mergeSpans(spans)) {
    out += text.slice(at, s.start) + MASK;
    at = s.end;
  }
  return out + text.slice(at);
}

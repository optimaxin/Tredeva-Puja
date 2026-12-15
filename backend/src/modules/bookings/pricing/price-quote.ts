import type {
  BookingMode,
  BookingTier,
  CityBandMatchType,
  CityBandName,
} from '../../../db/schema/bookings.js';
import { addMinutes, istParts, minutesBetween } from '../ist.js';
import { normaliseCity, windowHours, type PricingConfigData } from './config.js';

/**
 * THE pricing engine (docs/PHASE5_CONTRACT.md, "Pricing engine"). One pure function, no I/O, no clock, no
 * randomness: the caller loads the mode's base price and the config snapshot in one read and passes `now`.
 *
 * All amounts are integer paise, percentages are basis points (10000 = 100 %). Rounding is half-up to the nearest
 * paisa, ONCE per line, never accumulated. Order (part of the contract, covered by golden tests):
 *   base; tier, urgency, time of day (each on the BASE, not compounded); subtotal = sum so far;
 *   festival = subtotal x (highest surge - 1); Shubh Muhurat = (subtotal + festival) x premium (default +6 %);
 *   city band = (subtotal + festival + muhurat) x (band - 1); total = sum of lines.
 * Online bookings skip tier and city band. GST is charged ON TOP of the priced lines (never included in them):
 * taxable = sum of the lines, gst = round(taxable x gstBps / 10000), total payable = taxable + gst.
 */

export interface CityKey {
  city: string;
  state: string;
  pincode: string;
}

export interface PricingInput {
  pujaTypeId: string;
  categoryId: string | null;
  mode: BookingMode;
  basePricePaise: number;
  scheduledFor: Date;
  now: Date;
  cityKey: CityKey;
  tier: BookingTier;
  quantity: 1;
}

export interface CityBandRule {
  matchType: CityBandMatchType;
  matchValue: string;
  band: CityBandName;
  multiplierBps: number;
}

export interface FestivalSurgeRule {
  id: string;
  name: string;
  /** YYYY-MM-DD, IST, inclusive */
  startsOn: string;
  endsOn: string;
  multiplierBps: number;
  pujaTypeId: string | null;
  categoryId: string | null;
}

/** An admin-defined auspicious window for one puja; a slot starting inside it is priced `premiumBps` higher. */
export interface ShubhMuhuratRule {
  id: string;
  pujaTypeId: string;
  nameEn: string;
  nameHi: string | null;
  /** ISO instants; the window is [startsAt, endsAt). */
  startsAt: string;
  endsAt: string;
  premiumBps: number;
}

/** The active muhurat of `pujaTypeId` that contains `at`, or null. Shared by the quote and the slot list. */
export function findMuhurat(
  muhurats: readonly ShubhMuhuratRule[],
  pujaTypeId: string,
  at: Date,
): ShubhMuhuratRule | null {
  const t = at.getTime();
  return (
    muhurats.find(
      (m) =>
        m.pujaTypeId === pujaTypeId &&
        new Date(m.startsAt).getTime() <= t &&
        t < new Date(m.endsAt).getTime(),
    ) ?? null
  );
}

export interface PricingConfigSnapshot {
  version: number;
  isPlaceholder: boolean;
  data: PricingConfigData;
  /** Active rows only. */
  cityBands: CityBandRule[];
  /** Active rows only. */
  festivalSurges: FestivalSurgeRule[];
  /** Active rows only. */
  shubhMuhurats: ShubhMuhuratRule[];
}

export type QuoteLineCode =
  'base' | 'tier' | 'urgency' | 'time_of_day' | 'festival' | 'muhurat' | 'city_band';

export interface QuoteLine {
  code: QuoteLineCode;
  labelEn: string;
  labelHi: string;
  amountPaise: number;
  meta?: Record<string, unknown>;
}

export interface Quote {
  currency: 'INR';
  lines: QuoteLine[];
  totalPaise: number;
  taxablePaise: number;
  gstPaise: number;
  gstBps: number;
  configVersion: number;
  flags: string[];
  expiresAt: string;
}

const BPS = 10_000;
/** Neutral band used when the table has no `default` row either. */
const BUILT_IN_BAND: CityBandRule = {
  matchType: 'default',
  matchValue: '*',
  band: 'B',
  multiplierBps: BPS,
};

const LABELS: Record<QuoteLineCode, { en: string; hi: string }> = {
  base: { en: 'Base price', hi: 'मूल दक्षिणा' },
  tier: { en: 'Senior pandit', hi: 'वरिष्ठ पंडित' },
  urgency: { en: 'Short-notice booking', hi: 'अल्प सूचना बुकिंग' },
  time_of_day: { en: 'Early-morning / late-night slot', hi: 'प्रातः / रात्रि का समय' },
  festival: { en: 'Festival-season surcharge', hi: 'पर्व-काल अधिभार' },
  muhurat: { en: 'Shubh Muhurat (high demand)', hi: 'शुभ मुहूर्त (अधिक माँग)' },
  city_band: { en: 'City adjustment', hi: 'शहर के अनुसार समायोजन' },
};

/** round(amount x bps / 10000), half-up. Both operands are non-negative integers. */
export function mulBps(amountPaise: number, bps: number): number {
  return Math.floor((amountPaise * bps + BPS / 2) / BPS);
}

/** round(num / den), half-up, for non-negative integers. */
export function divRound(num: number, den: number): number {
  return Math.floor((2 * num + den) / (2 * den));
}

function assertInput(input: PricingInput): void {
  if (!Number.isSafeInteger(input.basePricePaise) || input.basePricePaise < 0) {
    throw new RangeError('basePricePaise must be a non-negative integer number of paise');
  }
  if (input.quantity !== 1) throw new RangeError('quantity must be 1');
}

function line(code: QuoteLineCode, amountPaise: number, meta?: Record<string, unknown>): QuoteLine {
  const l = LABELS[code];
  return { code, labelEn: l.en, labelHi: l.hi, amountPaise, ...(meta ? { meta } : {}) };
}

/** Picks the band: longest pincode prefix, then exact city, then the `default` row, then a neutral band. */
export function selectCityBand(
  bands: readonly CityBandRule[],
  key: CityKey,
): { rule: CityBandRule; matchedBy: CityBandMatchType | 'built_in' } {
  const prefixes = bands
    .filter((b) => b.matchType === 'pincode_prefix' && key.pincode.startsWith(b.matchValue))
    .sort((a, b) => b.matchValue.length - a.matchValue.length);
  if (prefixes[0]) return { rule: prefixes[0], matchedBy: 'pincode_prefix' };
  const city = normaliseCity(key.city);
  const byCity = bands.find((b) => b.matchType === 'city' && normaliseCity(b.matchValue) === city);
  if (byCity) return { rule: byCity, matchedBy: 'city' };
  const fallback = bands.find((b) => b.matchType === 'default');
  return fallback
    ? { rule: fallback, matchedBy: 'default' }
    : { rule: BUILT_IN_BAND, matchedBy: 'built_in' };
}

function applicableSurge(
  surges: readonly FestivalSurgeRule[],
  input: PricingInput,
  istDate: string,
): FestivalSurgeRule | null {
  let best: FestivalSurgeRule | null = null;
  for (const s of surges) {
    if (istDate < s.startsOn || istDate > s.endsOn) continue;
    if (s.pujaTypeId !== null && s.pujaTypeId !== input.pujaTypeId) continue;
    if (s.categoryId !== null && s.categoryId !== input.categoryId) continue;
    if (!best || s.multiplierBps > best.multiplierBps) best = s;
  }
  return best;
}

export function priceQuote(input: PricingInput, config: PricingConfigSnapshot): Quote {
  assertInput(input);
  const { data } = config;
  const offline = input.mode === 'offline';
  const ist = istParts(input.scheduledFor);
  const leadMinutes = minutesBetween(input.now, input.scheduledFor);
  const flags: string[] = [];
  const base = input.basePricePaise;
  const lines: QuoteLine[] = [line('base', base)];
  const push = (code: QuoteLineCode, amount: number, meta: Record<string, unknown>) => {
    if (amount > 0) lines.push(line(code, amount, meta));
  };

  // 2. tier (offline only)
  if (offline) {
    const rule = data.tiers.find((t) => t.tier === input.tier);
    if (!rule) throw new RangeError(`tier ${input.tier} is not configured`);
    push('tier', mulBps(base, rule.premiumBps), { tier: rule.tier, premiumBps: rule.premiumBps });
  }

  // 3. urgency: the first rule whose maxLeadMinutes covers the lead time; none beyond the largest
  const urgency = [...data.urgencyRules]
    .sort((a, b) => a.maxLeadMinutes - b.maxLeadMinutes)
    .find((r) => r.maxLeadMinutes >= leadMinutes);
  if (urgency) {
    push('urgency', mulBps(base, urgency.premiumBps), {
      premiumBps: urgency.premiumBps,
      maxLeadMinutes: urgency.maxLeadMinutes,
    });
  }

  // 4. time of day (IST hour window)
  const window = data.timeOfDayWindows.find((w) => windowHours(w).includes(ist.hour));
  if (window) {
    push('time_of_day', mulBps(base, window.premiumBps), {
      window: window.code,
      premiumBps: window.premiumBps,
    });
  }

  // 5. subtotal
  const subtotal = lines.reduce((sum, l) => sum + l.amountPaise, 0);

  // 6. festival: the single highest applicable surge, applied to the subtotal
  const surge = applicableSurge(config.festivalSurges, input, ist.date);
  const festival = surge ? mulBps(subtotal, surge.multiplierBps - BPS) : 0;
  if (surge) {
    push('festival', festival, {
      surgeId: surge.id,
      name: surge.name,
      multiplierBps: surge.multiplierBps,
    });
  }

  // 6b. Shubh Muhurat: the slot starts inside an admin-defined auspicious window of this puja (high demand).
  // Applied to subtotal + festival so the customer pays exactly premiumBps (default 6 %) more than without it.
  const muhurat = findMuhurat(config.shubhMuhurats, input.pujaTypeId, input.scheduledFor);
  const muhuratAmount = muhurat ? mulBps(subtotal + festival, muhurat.premiumBps) : 0;
  if (muhurat) {
    push('muhurat', muhuratAmount, {
      muhuratId: muhurat.id,
      name: muhurat.nameEn,
      premiumBps: muhurat.premiumBps,
    });
  }

  // 7. city band (offline only), applied to subtotal + festival + muhurat
  if (offline) {
    const { rule, matchedBy } = selectCityBand(config.cityBands, input.cityKey);
    if (matchedBy === 'default' || matchedBy === 'built_in') flags.push('city_band_default');
    push('city_band', mulBps(subtotal + festival + muhuratAmount, rule.multiplierBps - BPS), {
      band: rule.band,
      multiplierBps: rule.multiplierBps,
      matchedBy,
    });
  }

  // 8. the lines are the taxable value; 9. GST is added on top, and the customer pays taxable + GST
  const taxable = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  const gst = mulBps(taxable, data.gstBps);
  return {
    currency: 'INR',
    lines,
    totalPaise: taxable + gst,
    taxablePaise: taxable,
    gstPaise: gst,
    gstBps: data.gstBps,
    configVersion: config.version,
    flags,
    expiresAt: addMinutes(input.now, data.quoteTtlMinutes).toISOString(),
  };
}

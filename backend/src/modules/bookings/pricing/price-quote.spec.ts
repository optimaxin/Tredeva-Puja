import { PUJA_ID, NOW, pricingInput, snapshot } from '../testing/fixtures.js';
import {
  divRound,
  mulBps,
  priceQuote,
  selectCityBand,
  type CityBandRule,
  type ShubhMuhuratRule,
} from './price-quote.js';

const at = (iso: string) => new Date(iso);
const codes = (q: ReturnType<typeof priceQuote>) => q.lines.map((l) => l.code);
const amount = (q: ReturnType<typeof priceQuote>, code: string) =>
  q.lines.find((l) => l.code === code)?.amountPaise;

describe('rounding helpers', () => {
  it('rounds half up on the 0.5 paisa boundary, once', () => {
    expect(mulBps(10, 500)).toBe(1); // 0.50 -> 1
    expect(mulBps(9, 500)).toBe(0); // 0.45 -> 0
    expect(mulBps(30, 500)).toBe(2); // 1.50 -> 2
    expect(mulBps(50, 1500)).toBe(8); // 7.50 -> 8
    expect(mulBps(49, 1500)).toBe(7); // 7.35 -> 7
    expect(mulBps(0, 2000)).toBe(0);
    expect(mulBps(100_000, 0)).toBe(0);
  });

  it('divRound rounds half up for integers', () => {
    expect(divRound(1, 2)).toBe(1);
    expect(divRound(1, 3)).toBe(0);
    expect(divRound(2, 3)).toBe(1);
    expect(divRound(5, 10)).toBe(1);
    expect(divRound(4, 10)).toBe(0);
  });
});

describe('priceQuote golden cases (base 1000.00, GST 18 % on top, placeholder config)', () => {
  it('prices a plain offline booking at the base price and flags the default city band', () => {
    const q = priceQuote(pricingInput(), snapshot());
    expect(codes(q)).toEqual(['base']);
    expect(q).toMatchObject({
      currency: 'INR',
      totalPaise: 118_000,
      taxablePaise: 100_000,
      gstPaise: 18_000,
      gstBps: 1800,
      configVersion: 1,
      flags: ['city_band_default'],
      expiresAt: '2026-12-01T00:15:00.000Z',
    });
  });

  it('adds the senior tier on the base', () => {
    const q = priceQuote(pricingInput({ tier: 'senior' }), snapshot());
    expect(amount(q, 'tier')).toBe(20_000);
    expect(q.taxablePaise).toBe(120_000);
    expect(q.gstPaise).toBe(21_600);
    expect(q.totalPaise).toBe(141_600);
    expect(q.lines[1]?.meta).toEqual({ tier: 'senior', premiumBps: 2000 });
  });

  it('standard costs nothing extra and online has no tier at all', () => {
    expect(codes(priceQuote(pricingInput({ tier: 'standard' }), snapshot()))).toEqual(['base']);
    const online = priceQuote(pricingInput({ mode: 'online', tier: 'senior' }), snapshot());
    expect(codes(online)).toEqual(['base']);
    expect(online.flags).toEqual([]);
  });

  it.each([
    ['5 hours out (<= 6 h rule)', 300, 15_000],
    ['exactly 360 minutes still hits the 6 h rule', 360, 15_000],
    ['361 minutes falls to the 24 h rule', 361, 5_000],
    ['20 hours out', 1200, 5_000],
    ['exactly 1440 minutes', 1440, 5_000],
    ['1441 minutes is beyond every rule', 1441, undefined],
  ])('urgency: %s', (_label, leadMinutes, expected) => {
    const now = at('2026-12-01T00:00:00Z');
    const scheduledFor = new Date(now.getTime() + leadMinutes * 60_000);
    const q = priceQuote(pricingInput({ now, scheduledFor }), snapshot());
    expect(amount(q, 'urgency')).toBe(expected);
  });

  it.each([
    ['03:59 IST wraps into late night', '2026-12-06T22:29:00Z', 'late_night', 15_000],
    ['00:30 IST is late night', '2026-12-06T19:00:00Z', 'late_night', 15_000],
    ['04:00 IST is early morning', '2026-12-05T22:30:00Z', 'early_morning', 5_000],
    ['05:59 IST is early morning', '2026-12-06T00:29:00Z', 'early_morning', 5_000],
    ['06:00 IST has no window', '2026-12-06T00:30:00Z', undefined, undefined],
    ['20:59 IST has no window', '2026-12-06T15:29:00Z', undefined, undefined],
    ['21:00 IST is late night', '2026-12-06T15:30:00Z', 'late_night', 15_000],
    ['23:30 IST is late night', '2026-12-06T18:00:00Z', 'late_night', 15_000],
  ])('time of day (IST): %s', (_label, iso, window, expected) => {
    const q = priceQuote(pricingInput({ scheduledFor: at(iso) }), snapshot());
    expect(amount(q, 'time_of_day')).toBe(expected);
    expect(
      (q.lines.find((l) => l.code === 'time_of_day')?.meta as { window?: string })?.window,
    ).toBe(window);
  });

  it('applies a festival surge to the subtotal (base + premiums), not to the base alone', () => {
    const surge = {
      id: 's1',
      name: 'Diwali',
      startsOn: '2026-12-06',
      endsOn: '2026-12-08',
      multiplierBps: 12_000,
      pujaTypeId: null,
      categoryId: null,
    };
    const q = priceQuote(pricingInput({ tier: 'senior' }), snapshot({ festivalSurges: [surge] }));
    // base 100000 + tier 20000 = 120000; festival = 20 % of 120000
    expect(amount(q, 'festival')).toBe(24_000);
    expect(q.taxablePaise).toBe(144_000);
    expect(q.gstPaise).toBe(25_920);
    expect(q.totalPaise).toBe(169_920);
  });

  it('uses only the single highest surge (no stacking) and respects scope and dates (IST)', () => {
    const mk = (id: string, bps: number, over: object = {}) => ({
      id,
      name: id,
      startsOn: '2026-12-06',
      endsOn: '2026-12-06',
      multiplierBps: bps,
      pujaTypeId: null,
      categoryId: null,
      ...over,
    });
    const surges = [
      mk('low', 11_000),
      mk('high', 13_000),
      mk('other-puja', 20_000, { pujaTypeId: '99999999-9999-4999-8999-999999999999' }),
      mk('other-day', 25_000, { startsOn: '2026-12-07', endsOn: '2026-12-07' }),
      mk('category', 12_500, { categoryId: '22222222-2222-4222-8222-222222222222' }),
    ];
    const q = priceQuote(pricingInput(), snapshot({ festivalSurges: surges }));
    expect((q.lines.find((l) => l.code === 'festival')?.meta as { surgeId: string }).surgeId).toBe(
      'high',
    );
    expect(amount(q, 'festival')).toBe(30_000);

    // 00:30 IST on 6 Dec is still 5 Dec in UTC: the IST date decides.
    const early = priceQuote(
      pricingInput({ scheduledFor: at('2026-12-05T19:00:00Z') }),
      snapshot({ festivalSurges: [mk('only-6th', 12_000)] }),
    );
    expect(amount(early, 'festival')).toBe(Math.round((100_000 + 15_000) * 0.2));
  });

  it('matches puja-scoped surges only for that puja', () => {
    const s = {
      id: 'p',
      name: 'p',
      startsOn: '2026-12-06',
      endsOn: '2026-12-06',
      multiplierBps: 15_000,
      pujaTypeId: PUJA_ID,
      categoryId: null,
    };
    expect(amount(priceQuote(pricingInput(), snapshot({ festivalSurges: [s] })), 'festival')).toBe(
      50_000,
    );
    expect(
      amount(
        priceQuote(
          pricingInput({ pujaTypeId: '33333333-3333-4333-8333-333333333333' }),
          snapshot({ festivalSurges: [s] }),
        ),
        'festival',
      ),
    ).toBeUndefined();
  });

  it('applies the city band to subtotal + festival and picks the longest pincode prefix', () => {
    const bands: CityBandRule[] = [
      { matchType: 'default', matchValue: '*', band: 'B', multiplierBps: 10_000 },
      { matchType: 'city', matchValue: 'Bengaluru', band: 'B', multiplierBps: 10_500 },
      { matchType: 'pincode_prefix', matchValue: '56', band: 'A', multiplierBps: 11_000 },
      { matchType: 'pincode_prefix', matchValue: '5600', band: 'A', multiplierBps: 12_000 },
    ];
    const q = priceQuote(pricingInput(), snapshot({ cityBands: bands }));
    expect(amount(q, 'city_band')).toBe(20_000); // 5600 beats 56 beats city
    expect(q.flags).toEqual([]);
    expect(q.taxablePaise).toBe(120_000);
    expect(q.totalPaise).toBe(141_600);
    const byCity = priceQuote(
      pricingInput({ cityKey: { city: '  bengaluru ', state: 'KA', pincode: '999999' } }),
      snapshot({ cityBands: bands }),
    );
    expect(amount(byCity, 'city_band')).toBe(5_000);
    expect(byCity.lines.at(-1)?.meta).toMatchObject({ band: 'B', matchedBy: 'city' });
  });

  it('falls back to the default row, then to a neutral band, and flags both', () => {
    const noMatch = { city: 'Nowhere', state: 'X', pincode: '000000' };
    const def = priceQuote(pricingInput({ cityKey: noMatch }), snapshot());
    expect(def.flags).toEqual(['city_band_default']);
    const none = priceQuote(pricingInput({ cityKey: noMatch }), snapshot({ cityBands: [] }));
    expect(none.flags).toEqual(['city_band_default']);
    expect(none.taxablePaise).toBe(100_000);
    expect(none.totalPaise).toBe(118_000);
    expect(selectCityBand([], noMatch).matchedBy).toBe('built_in');
  });

  it('combines everything in the documented order (offline, senior, urgent, early, festival, band)', () => {
    // now 00:30 IST, slot 05:30 IST same day: lead 300 min, hour 5.
    const now = at('2026-11-30T19:00:00Z');
    const scheduledFor = at('2026-12-01T00:00:00Z');
    const surge = {
      id: 's',
      name: 's',
      startsOn: '2026-12-01',
      endsOn: '2026-12-01',
      multiplierBps: 12_500,
      pujaTypeId: null,
      categoryId: null,
    };
    const band: CityBandRule = {
      matchType: 'pincode_prefix',
      matchValue: '560',
      band: 'A',
      multiplierBps: 11_000,
    };
    const q = priceQuote(
      pricingInput({ now, scheduledFor, tier: 'senior' }),
      snapshot({ festivalSurges: [surge], cityBands: [band] }),
    );
    expect(q.lines.map((l) => [l.code, l.amountPaise])).toEqual([
      ['base', 100_000],
      ['tier', 20_000],
      ['urgency', 15_000],
      ['time_of_day', 5_000],
      ['festival', 35_000], // 25 % of 140000
      ['city_band', 17_500], // 10 % of 175000
    ]);
    expect(q.taxablePaise).toBe(192_500);
    expect(q.gstPaise).toBe(34_650);
    expect(q.totalPaise).toBe(227_150);
    expect(q.taxablePaise + q.gstPaise).toBe(q.totalPaise);
  });

  it('online keeps urgency, time of day and festival but skips tier and city band', () => {
    const now = at('2026-11-30T19:00:00Z');
    const scheduledFor = at('2026-12-01T00:00:00Z');
    const surge = {
      id: 's',
      name: 's',
      startsOn: '2026-12-01',
      endsOn: '2026-12-01',
      multiplierBps: 12_500,
      pujaTypeId: null,
      categoryId: null,
    };
    const band: CityBandRule = {
      matchType: 'default',
      matchValue: '*',
      band: 'A',
      multiplierBps: 13_000,
    };
    const q = priceQuote(
      pricingInput({ now, scheduledFor, tier: 'senior', mode: 'online' }),
      snapshot({ festivalSurges: [surge], cityBands: [band] }),
    );
    expect(codes(q)).toEqual(['base', 'urgency', 'time_of_day', 'festival']);
    expect(q.taxablePaise).toBe(100_000 + 15_000 + 5_000 + 30_000);
    expect(q.gstPaise).toBe(27_000);
    expect(q.totalPaise).toBe(177_000);
  });

  it('rounds each line half-up on its own (0.5 paisa edges) and never accumulates', () => {
    // base 15 paise: tier 20 % = 3.0; urgency off (5 days); a 5 % early window is 0.75 -> 1
    const q = priceQuote(
      pricingInput({ basePricePaise: 15, scheduledFor: at('2026-12-06T00:29:00Z') }),
      snapshot(),
    );
    expect(amount(q, 'time_of_day')).toBe(1);
    expect(q.taxablePaise).toBe(16);
    expect(q.gstPaise).toBe(3); // 2.88 -> 3
    expect(q.totalPaise).toBe(19);
    // base 10 paise at 5 % = exactly 0.5 -> rounds UP to 1
    const edge = priceQuote(
      pricingInput({ basePricePaise: 10, scheduledFor: at('2026-12-06T00:29:00Z') }),
      snapshot(),
    );
    expect(amount(edge, 'time_of_day')).toBe(1);
    // 9 paise at 5 % = 0.45 -> 0 -> no line at all
    const none = priceQuote(
      pricingInput({ basePricePaise: 9, scheduledFor: at('2026-12-06T00:29:00Z') }),
      snapshot(),
    );
    expect(codes(none)).toEqual(['base']);
  });

  it('handles a zero base price and a GST rate of 0', () => {
    const zero = priceQuote(pricingInput({ basePricePaise: 0 }), snapshot());
    expect(zero).toMatchObject({ totalPaise: 0, taxablePaise: 0, gstPaise: 0 });
    const noGst = priceQuote(pricingInput(), snapshot({ data: { ...snapshot().data, gstBps: 0 } }));
    expect(noGst).toMatchObject({ totalPaise: 100_000, taxablePaise: 100_000, gstPaise: 0 });
  });

  it('rejects a non-integer or negative base price and an unconfigured tier', () => {
    expect(() => priceQuote(pricingInput({ basePricePaise: 10.5 }), snapshot())).toThrow(
      RangeError,
    );
    expect(() => priceQuote(pricingInput({ basePricePaise: -1 }), snapshot())).toThrow(RangeError);
    const noSenior = snapshot({
      data: { ...snapshot().data, tiers: [{ tier: 'standard', premiumBps: 0 }] },
    });
    expect(() => priceQuote(pricingInput({ tier: 'senior' }), noSenior)).toThrow(/senior/);
  });

  it('is pure: the same input gives the same quote and the input is not mutated', () => {
    const input = pricingInput({ tier: 'senior' });
    const cfg = snapshot();
    const frozen = JSON.stringify(cfg);
    expect(priceQuote(input, cfg)).toEqual(priceQuote(input, cfg));
    expect(JSON.stringify(cfg)).toBe(frozen);
    expect(NOW.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

// A small deterministic PRNG so the generated cases are reproducible.
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('priceQuote properties (200 generated inputs)', () => {
  const rand = mulberry32(20261201);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const cases = Array.from({ length: 200 }, () => {
    const now = new Date(NOW.getTime() + int(0, 40) * 86_400_000);
    const scheduledFor = new Date(now.getTime() + int(60, 60 * 24 * 20) * 60_000);
    const ist = scheduledFor.toISOString().slice(0, 10);
    const surges =
      rand() < 0.5
        ? [
            {
              id: 'g',
              name: 'g',
              startsOn: ist,
              endsOn: ist,
              multiplierBps: int(10_000, 20_000),
              pujaTypeId: null,
              categoryId: null,
            },
          ]
        : [];
    const bands: CityBandRule[] = [
      { matchType: 'default', matchValue: '*', band: 'C', multiplierBps: int(10_000, 15_000) },
    ];
    return {
      input: pricingInput({
        basePricePaise: int(0, 5_000_000),
        mode: rand() < 0.3 ? 'online' : 'offline',
        tier: rand() < 0.5 ? 'senior' : 'standard',
        now,
        scheduledFor,
      }),
      cfg: snapshot({
        data: { ...snapshot().data, gstBps: [0, 500, 1200, 1800, 2800][int(0, 4)]! },
        festivalSurges: surges,
        cityBands: bands,
      }),
    };
  });

  it('sum(lines) = taxable, gst = round(taxable x rate), total = taxable + gst, integers, no negative line', () => {
    for (const { input, cfg } of cases) {
      const q = priceQuote(input, cfg);
      expect(q.lines.reduce((s, l) => s + l.amountPaise, 0)).toBe(q.taxablePaise);
      expect(q.gstPaise).toBe(Math.floor((q.taxablePaise * cfg.data.gstBps + 5_000) / 10_000));
      expect(q.taxablePaise + q.gstPaise).toBe(q.totalPaise);
      expect(q.taxablePaise).toBeLessThanOrEqual(q.totalPaise);
      expect(Number.isInteger(q.gstPaise)).toBe(true);
      for (const l of q.lines) {
        expect(Number.isInteger(l.amountPaise)).toBe(true);
        expect(l.amountPaise).toBeGreaterThanOrEqual(0);
      }
      expect(q.taxablePaise).toBeGreaterThanOrEqual(input.basePricePaise);
      expect(q.totalPaise).toBeGreaterThanOrEqual(input.basePricePaise);
    }
  });

  it('a higher premium anywhere in the config never lowers the price', () => {
    for (const { input, cfg } of cases) {
      const before = priceQuote(input, cfg).totalPaise;
      const bumped = {
        ...cfg,
        data: {
          ...cfg.data,
          tiers: cfg.data.tiers.map((t) =>
            t.tier === 'senior' ? { ...t, premiumBps: t.premiumBps + 500 } : t,
          ),
          urgencyRules: cfg.data.urgencyRules.map((r) => ({
            ...r,
            premiumBps: r.premiumBps + 500,
          })),
          timeOfDayWindows: cfg.data.timeOfDayWindows.map((w) => ({
            ...w,
            premiumBps: w.premiumBps + 500,
          })),
        },
        festivalSurges: cfg.festivalSurges.map((s) => ({
          ...s,
          multiplierBps: s.multiplierBps + 500,
        })),
        cityBands: cfg.cityBands.map((b) => ({ ...b, multiplierBps: b.multiplierBps + 500 })),
      };
      expect(priceQuote(input, bumped).totalPaise).toBeGreaterThanOrEqual(before);
    }
  });

  it('a higher base price never lowers the total', () => {
    for (const { input, cfg } of cases.slice(0, 60)) {
      const a = priceQuote(input, cfg).totalPaise;
      const b = priceQuote({ ...input, basePricePaise: input.basePricePaise + 1 }, cfg).totalPaise;
      expect(b).toBeGreaterThanOrEqual(a);
    }
  });
});

describe('GST is charged on top of the priced lines', () => {
  it('total = taxable + gst, taxable = sum(lines), gst = round(taxable x 18 %)', () => {
    const q = priceQuote(pricingInput({ tier: 'senior' }), snapshot());
    const sum = q.lines.reduce((s, l) => s + l.amountPaise, 0);
    expect(sum).toBe(120_000);
    expect(q.taxablePaise).toBe(sum);
    expect(q.gstPaise).toBe(Math.round(q.taxablePaise * 0.18));
    expect(q.totalPaise).toBe(q.taxablePaise + q.gstPaise);
    expect(q.totalPaise).toBe(141_600);
  });
});

describe('Shubh Muhurat (+6 % high-demand price)', () => {
  const muhurat = (over: Partial<ShubhMuhuratRule> = {}): ShubhMuhuratRule => ({
    id: 'm1',
    pujaTypeId: PUJA_ID,
    nameEn: 'Abhijit Muhurat',
    nameHi: 'अभिजित मुहूर्त',
    startsAt: '2026-12-06T04:00:00.000Z',
    endsAt: '2026-12-06T05:00:00.000Z', // scheduledFor (04:30Z) is inside
    premiumBps: 600,
    ...over,
  });

  it('adds exactly 6 % to the price of a slot inside the window', () => {
    const plain = priceQuote(pricingInput(), snapshot());
    const q = priceQuote(pricingInput(), snapshot({ shubhMuhurats: [muhurat()] }));
    expect(amount(q, 'muhurat')).toBe(6_000); // 6 % of 100000
    expect(q.taxablePaise).toBe(plain.taxablePaise + 6_000);
    expect(q.lines.find((l) => l.code === 'muhurat')?.meta).toMatchObject({
      muhuratId: 'm1',
      premiumBps: 600,
    });
  });

  it('applies on subtotal + festival, before the city band', () => {
    const surge = {
      id: 's1',
      name: 'Diwali',
      startsOn: '2026-12-06',
      endsOn: '2026-12-06',
      multiplierBps: 12_000,
      pujaTypeId: null,
      categoryId: null,
    };
    const q = priceQuote(
      pricingInput(),
      snapshot({ festivalSurges: [surge], shubhMuhurats: [muhurat()] }),
    );
    expect(amount(q, 'festival')).toBe(20_000);
    expect(amount(q, 'muhurat')).toBe(7_200); // 6 % of 120000
    expect(codes(q).indexOf('muhurat')).toBeGreaterThan(codes(q).indexOf('festival'));
  });

  it('does not apply to another puja, outside the window, or at the exclusive end', () => {
    const inputs = [
      snapshot({ shubhMuhurats: [muhurat({ pujaTypeId: 'other' })] }),
      snapshot({
        shubhMuhurats: [
          muhurat({ startsAt: '2026-12-06T05:00:00.000Z', endsAt: '2026-12-06T06:00:00.000Z' }),
        ],
      }),
      snapshot({
        shubhMuhurats: [
          muhurat({ startsAt: '2026-12-06T03:00:00.000Z', endsAt: '2026-12-06T04:30:00.000Z' }),
        ],
      }),
    ];
    for (const cfg of inputs)
      expect(codes(priceQuote(pricingInput(), cfg))).not.toContain('muhurat');
  });

  it('honours a custom premium', () => {
    const q = priceQuote(
      pricingInput(),
      snapshot({ shubhMuhurats: [muhurat({ premiumBps: 1000 })] }),
    );
    expect(amount(q, 'muhurat')).toBe(10_000);
  });
});

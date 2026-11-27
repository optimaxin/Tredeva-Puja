import { placeholderPricingData, placeholderRefundPolicyData } from '../testing/fixtures.js';
import { isoDateSchema } from '../dto/schemas.js';
import {
  cityBandInputSchema,
  festivalSurgeInputSchema,
  normaliseCity,
  pricingConfigDataSchema,
  refundPolicyDataSchema,
  windowHours,
} from './config.js';

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? [];

describe('pricing config schema', () => {
  it('accepts the placeholder seed (the SQL seed must always validate)', () => {
    expect(pricingConfigDataSchema.safeParse(placeholderPricingData()).success).toBe(true);
    expect(refundPolicyDataSchema.safeParse(placeholderRefundPolicyData()).success).toBe(true);
  });

  it('rejects unknown keys and floats (money and percentages are integers)', () => {
    expect(
      pricingConfigDataSchema.safeParse({ ...placeholderPricingData(), extra: 1 }).success,
    ).toBe(false);
    expect(
      pricingConfigDataSchema.safeParse({ ...placeholderPricingData(), gstBps: 18.5 }).success,
    ).toBe(false);
    expect(
      refundPolicyDataSchema.safeParse({ ...placeholderRefundPolicyData(), afterDispatchBps: 12.5 })
        .success,
    ).toBe(false);
  });

  it('keeps every premium non-negative so a quote line can never be negative', () => {
    const data = placeholderPricingData();
    data.urgencyRules[0]!.premiumBps = -1;
    expect(pricingConfigDataSchema.safeParse(data).success).toBe(false);
    const tiers = placeholderPricingData();
    tiers.tiers[1]!.premiumBps = -500;
    expect(pricingConfigDataSchema.safeParse(tiers).success).toBe(false);
    for (const bad of [9_999, 0, 30_001, -1]) {
      expect(
        cityBandInputSchema.safeParse({
          matchType: 'default',
          matchValue: '*',
          band: 'A',
          multiplierBps: bad,
        }).success,
      ).toBe(false);
    }
  });

  it('requires a free standard tier, unique tiers and increasing urgency rules', () => {
    const noStandard = placeholderPricingData();
    noStandard.tiers = [{ tier: 'senior', premiumBps: 100 }];
    expect(messages(pricingConfigDataSchema.safeParse(noStandard))).toContain(
      'the standard tier is required',
    );
    const paidStandard = placeholderPricingData();
    paidStandard.tiers[0]!.premiumBps = 100;
    expect(messages(pricingConfigDataSchema.safeParse(paidStandard))).toContain(
      'the standard tier costs 0 extra',
    );
    const dup = placeholderPricingData();
    dup.tiers.push({ tier: 'senior', premiumBps: 1 });
    expect(pricingConfigDataSchema.safeParse(dup).success).toBe(false);
    const order = placeholderPricingData();
    order.urgencyRules = [
      { maxLeadMinutes: 600, premiumBps: 100 },
      { maxLeadMinutes: 600, premiumBps: 200 },
    ];
    expect(messages(pricingConfigDataSchema.safeParse(order))).toContain(
      'must be strictly increasing',
    );
  });

  it('validates the day window and time-of-day windows (no overlaps, wrap past midnight is fine)', () => {
    const day = placeholderPricingData();
    day.dayEnd = '05:00';
    expect(messages(pricingConfigDataSchema.safeParse(day))).toContain(
      'dayEnd must be after dayStart',
    );
    const overlap = placeholderPricingData();
    overlap.timeOfDayWindows = [
      { code: 'a', startHour: 20, endHour: 2, premiumBps: 100 },
      { code: 'b', startHour: 1, endHour: 5, premiumBps: 100 },
    ];
    expect(pricingConfigDataSchema.safeParse(overlap).success).toBe(false);
    const empty = placeholderPricingData();
    empty.timeOfDayWindows = [{ code: 'a', startHour: 5, endHour: 5, premiumBps: 100 }];
    expect(pricingConfigDataSchema.safeParse(empty).success).toBe(false);
    expect(windowHours({ startHour: 21, endHour: 4 })).toEqual([0, 1, 2, 3, 21, 22, 23]);
    expect(windowHours({ startHour: 22, endHour: 24 })).toEqual([22, 23]);
    expect(windowHours({ startHour: 4, endHour: 6 })).toEqual([4, 5]);
  });

  it('the refund policy cannot refund more for a later cancellation', () => {
    const p = placeholderRefundPolicyData();
    p.afterDispatchBps = p.afterAssignmentBps + 1;
    expect(refundPolicyDataSchema.safeParse(p).success).toBe(false);
    const q = placeholderRefundPolicyData();
    q.afterStartBps = q.afterDispatchBps + 1;
    expect(refundPolicyDataSchema.safeParse(q).success).toBe(false);
    expect(
      refundPolicyDataSchema.safeParse({
        ...placeholderRefundPolicyData(),
        beforeAssignmentBps: 10_001,
      }).success,
    ).toBe(false);
  });

  it('validates band and surge inputs', () => {
    expect(
      cityBandInputSchema.safeParse({
        matchType: 'pincode_prefix',
        matchValue: '56',
        band: 'A',
        multiplierBps: 11_000,
      }).success,
    ).toBe(true);
    expect(
      cityBandInputSchema.safeParse({
        matchType: 'pincode_prefix',
        matchValue: 'ab',
        band: 'A',
        multiplierBps: 11_000,
      }).success,
    ).toBe(false);
    expect(
      cityBandInputSchema.safeParse({
        matchType: 'city',
        matchValue: ' Pune ',
        band: 'B',
        multiplierBps: 10_500,
      }).success,
    ).toBe(true);
    expect(
      cityBandInputSchema.safeParse({ matchType: 'default', band: 'B', multiplierBps: 10_000 })
        .data,
    ).toMatchObject({ matchValue: '*' });
    const surge = {
      name: 'Diwali',
      startsOn: '2026-11-08',
      endsOn: '2026-11-10',
      multiplierBps: 12_000,
    };
    expect(festivalSurgeInputSchema.safeParse(surge).success).toBe(true);
    expect(festivalSurgeInputSchema.safeParse({ ...surge, endsOn: '2026-11-01' }).success).toBe(
      false,
    );
    expect(
      festivalSurgeInputSchema.safeParse({
        ...surge,
        pujaTypeId: '11111111-1111-4111-8111-111111111111',
        categoryId: '22222222-2222-4222-8222-222222222222',
      }).success,
    ).toBe(false);
  });

  it('normalises city names the same way for storing and matching', () => {
    expect(normaliseCity('  Bengaluru ')).toBe('bengaluru');
    expect(normaliseCity('New   Delhi')).toBe('new delhi');
  });

  it('isoDateSchema accepts real calendar dates only', () => {
    expect(isoDateSchema.safeParse('2026-12-03').success).toBe(true);
    expect(isoDateSchema.safeParse('2028-02-29').success).toBe(true);
    for (const bad of ['2026-13-45', '2026-02-30', '2026-2-3', '03-12-2026', '']) {
      expect(isoDateSchema.safeParse(bad).success).toBe(false);
    }
  });
});

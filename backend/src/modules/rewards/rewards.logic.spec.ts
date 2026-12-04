import {
  generateReferralCode,
  pointsForTaxable,
  REFERRAL_CODE_RE,
  reachedTiers,
  tierProgress,
} from './rewards.logic.js';

const TIERS = [25, 100, 250, 500].map((threshold) => ({ id: `t${threshold}`, threshold }));

describe('pointsForTaxable (1 point per Rs 10 of taxable, floored)', () => {
  it.each([
    [0, 0],
    [999, 0],
    [1000, 1],
    [1999, 1],
    [2000, 2],
    [97_458, 97], // golden: Rs 974.58 taxable -> 97 points
    [100_000, 100],
    [-5, 0],
  ])('%i paise -> %i points', (paise, points) => {
    expect(pointsForTaxable(paise, 1000)).toBe(points);
  });
  it('rejects non-integers and a non-positive rate instead of crediting garbage', () => {
    expect(pointsForTaxable(1500.5, 1000)).toBe(0);
    expect(pointsForTaxable(5000, 0)).toBe(0);
  });
  it('follows a changed rate', () => {
    expect(pointsForTaxable(10_000, 500)).toBe(20);
  });
});

describe('tier thresholds 25 / 100 / 250 / 500', () => {
  it.each([
    [0, []],
    [24, []],
    [25, [25]],
    [99, [25]],
    [100, [25, 100]],
    [249, [25, 100]],
    [250, [25, 100, 250]],
    [499, [25, 100, 250]],
    [500, [25, 100, 250, 500]],
    [9999, [25, 100, 250, 500]],
  ])('%i completed -> tiers %j', (count, expected) => {
    expect(reachedTiers(count, TIERS).map((t) => t.threshold)).toEqual(expected);
  });

  it('progress: current, next, remaining and percent', () => {
    expect(tierProgress(0, TIERS)).toMatchObject({ current: null, remaining: 25, percent: 0 });
    expect(tierProgress(24, TIERS)).toMatchObject({ current: null, remaining: 1, percent: 96 });
    expect(tierProgress(25, TIERS)).toMatchObject({
      current: { threshold: 25 },
      next: { threshold: 100 },
      remaining: 75,
      percent: 0,
    });
    expect(tierProgress(62, TIERS).percent).toBe(49); // (62-25)/75
    expect(tierProgress(500, TIERS)).toMatchObject({
      current: { threshold: 500 },
      next: null,
      remaining: 0,
      percent: 100,
    });
  });

  it('unsorted input is fine', () => {
    expect(reachedTiers(100, [TIERS[2]!, TIERS[0]!, TIERS[1]!]).map((t) => t.threshold)).toEqual([
      25, 100,
    ]);
  });
});

describe('referral codes', () => {
  it('are 8 chars from the unambiguous alphabet', () => {
    for (let i = 0; i < 500; i++) expect(generateReferralCode()).toMatch(REFERRAL_CODE_RE);
    expect('0O1I').not.toMatch(/[A-HJ-NP-Z2-9]/);
  });
  it('do not collide in a small sample', () => {
    expect(new Set(Array.from({ length: 2000 }, generateReferralCode)).size).toBe(2000);
  });
});

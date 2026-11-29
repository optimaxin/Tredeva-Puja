import { chadawaConfigDataSchema, type ChadawaConfigData } from './config.js';
import { computeFee } from './fee.js';

const cfg = (over: Partial<ChadawaConfigData> = {}): ChadawaConfigData => ({
  feeBps: 300,
  feeMinPaise: 1000,
  feeMaxPaise: 50_000,
  gstOnFeeBps: 1800,
  minOfferingPaise: 10_000,
  maxOfferingPaise: 10_000_000,
  ...over,
});

describe('computeFee (golden)', () => {
  it('3 % of INR 1,000.00 is INR 30.00, with the 18 % GST INSIDE the fee', () => {
    // fee 3000 paise; taxable = round(3000 x 10000 / 11800) = 2542 (2542.37), gst = 458
    expect(computeFee(100_000, cfg())).toEqual({
      offeringPaise: 100_000,
      feePaise: 3000,
      feeTaxablePaise: 2542,
      feeGstPaise: 458,
      totalPaise: 103_000,
    });
  });

  it('clamps UP to the minimum fee', () => {
    // 3 % of INR 100 = 300 paise < the INR 10 floor
    expect(computeFee(10_000, cfg())).toEqual({
      offeringPaise: 10_000,
      feePaise: 1000,
      feeTaxablePaise: 847, // 847.46
      feeGstPaise: 153,
      totalPaise: 11_000,
    });
  });

  it('clamps DOWN to the maximum fee', () => {
    // 3 % of INR 1,00,000 = 300000 paise > the INR 500 cap
    expect(computeFee(10_000_000, cfg())).toEqual({
      offeringPaise: 10_000_000,
      feePaise: 50_000,
      feeTaxablePaise: 42_373, // 42372.88
      feeGstPaise: 7627,
      totalPaise: 10_050_000,
    });
  });

  it('sits exactly on a clamp boundary without moving', () => {
    // 1000 paise fee at INR 333.33... : 33333 x 3 % = 999.99 -> 1000 (half-up) = the floor
    expect(computeFee(33_333, cfg()).feePaise).toBe(1000);
    // 3 % of 1,666,666 = 49999.98 -> 50000 = the cap
    expect(computeFee(1_666_666, cfg()).feePaise).toBe(50_000);
  });

  it('rounds the percentage half-up to the nearest paisa, once', () => {
    // 1.5 % of 100100 paise = 1501.5 -> 1502
    expect(computeFee(100_100, cfg({ feeBps: 150, feeMinPaise: 0 })).feePaise).toBe(1502);
    // 1.5 % of 100099 = 1501.485 -> 1501
    expect(computeFee(100_099, cfg({ feeBps: 150, feeMinPaise: 0 })).feePaise).toBe(1501);
    // exactly .5 rounds UP: 0.5 % of 10100 = 50.5 -> 51
    expect(computeFee(10_100, cfg({ feeBps: 50, feeMinPaise: 0 })).feePaise).toBe(51);
  });

  it('splits the fee GST half-up too, and fee = taxable + gst always', () => {
    // fee 1001 at 18 %: 1001 x 10000 / 11800 = 848.31 -> 848, gst 153
    const f = computeFee(33_367, cfg({ feeMinPaise: 0, feeBps: 300 }));
    expect(f.feePaise).toBe(1001);
    expect(f.feeTaxablePaise).toBe(848);
    expect(f.feeGstPaise).toBe(153);
  });

  it('a zero fee configuration charges only the offering', () => {
    const f = computeFee(50_100, cfg({ feeBps: 0, feeMinPaise: 0, feeMaxPaise: 0 }));
    expect(f).toEqual({
      offeringPaise: 50_100,
      feePaise: 0,
      feeTaxablePaise: 0,
      feeGstPaise: 0,
      totalPaise: 50_100,
    });
  });

  it('with no GST on the fee the whole fee is taxable value', () => {
    const f = computeFee(100_000, cfg({ gstOnFeeBps: 0 }));
    expect(f.feeTaxablePaise).toBe(3000);
    expect(f.feeGstPaise).toBe(0);
  });

  it('never touches the offering and never exceeds integer precision on large amounts', () => {
    const big = computeFee(999_999_999, cfg({ feeBps: 2000, feeMaxPaise: 1_000_000_000 }));
    expect(big.offeringPaise).toBe(999_999_999);
    expect(big.feePaise).toBe(200_000_000); // 199999999.8 -> 200000000
    expect(big.totalPaise).toBe(1_199_999_999);
  });

  it('refuses a non-integer, zero or negative offering', () => {
    for (const bad of [0, -1, 10.5, Number.NaN, Infinity]) {
      expect(() => computeFee(bad, cfg())).toThrow(RangeError);
    }
  });

  it('holds its invariants over 500 generated offerings and configs', () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const min = rnd(5000);
      const c = cfg({
        feeBps: rnd(2001),
        feeMinPaise: min,
        feeMaxPaise: min + rnd(100_000),
        gstOnFeeBps: rnd(5001),
      });
      const offering = 100 + rnd(50_000_000);
      const f = computeFee(offering, c);
      expect(f.totalPaise).toBe(f.offeringPaise + f.feePaise);
      expect(f.feeTaxablePaise + f.feeGstPaise).toBe(f.feePaise);
      expect(f.feePaise).toBeGreaterThanOrEqual(c.feeMinPaise);
      expect(f.feePaise).toBeLessThanOrEqual(c.feeMaxPaise);
      expect(f.feeGstPaise).toBeGreaterThanOrEqual(0);
      // monotone in the offering for a fixed config
      expect(computeFee(offering + 1, c).feePaise).toBeGreaterThanOrEqual(f.feePaise);
    }
  });
});

describe('chadawaConfigDataSchema', () => {
  it('accepts a sane config and rejects unknown keys (strict)', () => {
    expect(chadawaConfigDataSchema.safeParse(cfg()).success).toBe(true);
    expect(chadawaConfigDataSchema.safeParse({ ...cfg(), surprise: 1 }).success).toBe(false);
  });

  it('rejects an inverted fee range, an inverted offering range, floats and out-of-range values', () => {
    expect(
      chadawaConfigDataSchema.safeParse(cfg({ feeMinPaise: 5000, feeMaxPaise: 100 })).success,
    ).toBe(false);
    expect(
      chadawaConfigDataSchema.safeParse(cfg({ minOfferingPaise: 90_000, maxOfferingPaise: 10_000 }))
        .success,
    ).toBe(false);
    expect(chadawaConfigDataSchema.safeParse(cfg({ feeBps: 1.5 })).success).toBe(false);
    expect(chadawaConfigDataSchema.safeParse(cfg({ feeBps: 5000 })).success).toBe(false);
    expect(chadawaConfigDataSchema.safeParse(cfg({ minOfferingPaise: 50 })).success).toBe(false);
  });
});

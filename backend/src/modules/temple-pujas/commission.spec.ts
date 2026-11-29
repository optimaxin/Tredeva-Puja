import { splitPrice } from './commission.js';

describe('splitPrice: commission rounds half up, transfer is the rest', () => {
  it.each([
    [110_000, 0, 0, 110_000],
    [110_000, 1000, 11_000, 99_000],
    [110_000, 1250, 13_750, 96_250],
    // 10.5 paise of commission rounds UP to 11; 10.4 down
    [105, 1000, 11, 94],
    [104, 1000, 10, 94],
    [100, 1, 0, 100],
    [10_000, 1, 1, 9_999],
    [199, 5000, 100, 99],
    [100, 10_000, 100, 0],
  ])('price %i at %i bps -> commission %i, transfer %i', (price, bps, commission, transfer) => {
    expect(splitPrice(price, bps)).toEqual({
      commissionPaise: commission,
      transferPaise: transfer,
    });
  });

  it('always adds up to the price, for every price and rate in a sweep', () => {
    for (let price = 100; price <= 5000; price += 37) {
      for (let bps = 0; bps <= 10_000; bps += 250) {
        const { commissionPaise, transferPaise } = splitPrice(price, bps);
        expect(commissionPaise + transferPaise).toBe(price);
        expect(Number.isInteger(commissionPaise)).toBe(true);
        expect(commissionPaise).toBeGreaterThanOrEqual(0);
        expect(transferPaise).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('refuses nonsense', () => {
    expect(() => splitPrice(0, 0)).toThrow(RangeError);
    expect(() => splitPrice(-5, 0)).toThrow(RangeError);
    expect(() => splitPrice(100.5, 0)).toThrow(RangeError);
    expect(() => splitPrice(100, -1)).toThrow(RangeError);
    expect(() => splitPrice(100, 10_001)).toThrow(RangeError);
    expect(() => splitPrice(100, 1.5)).toThrow(RangeError);
  });
});

import {
  divRoundHalfUp,
  invoiceSupply,
  isIntraState,
  splitCredit,
  splitGst,
  type InvoiceTax,
} from './gst.js';

describe('isIntraState', () => {
  it('is intra-state only when both states are known and equal (case and spacing ignored)', () => {
    expect(isIntraState('Karnataka', 'Karnataka')).toBe(true);
    expect(isIntraState('  karnataka ', 'KARNATAKA')).toBe(true);
    expect(isIntraState('Tamil  Nadu', 'tamil nadu')).toBe(true);
    expect(isIntraState('Kerala', 'Karnataka')).toBe(false);
  });

  it('treats an unknown customer state as inter-state (IGST), never as the seller state', () => {
    expect(isIntraState(null, 'Karnataka')).toBe(false);
    expect(isIntraState(undefined, 'Karnataka')).toBe(false);
    expect(isIntraState('   ', 'Karnataka')).toBe(false);
    // ...and an unconfigured seller state (dev) never matches anything.
    expect(isIntraState('Karnataka', '')).toBe(false);
  });
});

describe('splitGst (golden cases)', () => {
  // INR 1,000.00 inclusive of 18 %: taxable 847.46 (84746), GST 152.54 (15254).
  const even = { taxablePaise: 84_746, gstPaise: 15_254 };

  it('intra-state: CGST + SGST, half each', () => {
    expect(splitGst(even, true)).toEqual({
      taxablePaise: 84_746,
      gstPaise: 15_254,
      cgstPaise: 7_627,
      sgstPaise: 7_627,
      igstPaise: 0,
      supply: 'intra',
    });
  });

  it('inter-state: all of it is IGST', () => {
    expect(splitGst(even, false)).toEqual({
      taxablePaise: 84_746,
      gstPaise: 15_254,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 15_254,
      supply: 'inter',
    });
  });

  it('an odd paisa goes to SGST so that CGST + SGST is exactly the GST', () => {
    const s = splitGst({ taxablePaise: 84_745, gstPaise: 15_255 }, true);
    expect([s.cgstPaise, s.sgstPaise]).toEqual([7_627, 7_628]);
    expect(s.cgstPaise + s.sgstPaise).toBe(15_255);
  });

  it('zero GST splits to zero', () => {
    expect(splitGst({ taxablePaise: 5_000, gstPaise: 0 }, true)).toMatchObject({
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
    });
  });

  it('holds the invoices table constraint for every total from INR 1 to INR 3,000 (18 %, half-up)', () => {
    for (let total = 100; total <= 300_000; total += 37) {
      const taxable = Math.round((total * 10_000) / 11_800);
      const gst = total - taxable;
      for (const intra of [true, false]) {
        const s = splitGst({ taxablePaise: taxable, gstPaise: gst }, intra);
        expect(s.cgstPaise + s.sgstPaise + s.igstPaise).toBe(gst);
        expect(s.taxablePaise + s.gstPaise).toBe(total);
        if (intra) expect(Math.abs(s.cgstPaise - s.sgstPaise)).toBeLessThanOrEqual(1);
      }
    }
  });
});

const invoiceOf = (taxablePaise: number, gstPaise: number, intra: boolean): InvoiceTax => ({
  taxablePaise,
  gstPaise,
  cgstPaise: intra ? Math.floor(gstPaise / 2) : 0,
  sgstPaise: intra ? gstPaise - Math.floor(gstPaise / 2) : 0,
  igstPaise: intra ? 0 : gstPaise,
});

describe('divRoundHalfUp / invoiceSupply', () => {
  it('rounds .5 up and is exact on big numbers', () => {
    expect(divRoundHalfUp(1n, 2n)).toBe(1n);
    expect(divRoundHalfUp(5n, 10n)).toBe(1n);
    expect(divRoundHalfUp(4n, 10n)).toBe(0n);
    expect(divRoundHalfUp(15n, 10n)).toBe(2n);
    expect(divRoundHalfUp(9_007_199_254_740_993n * 3n, 3n)).toBe(9_007_199_254_740_993n);
  });

  it('reads the supply from what the invoice stored, a zero-GST invoice reads as inter', () => {
    expect(invoiceSupply(invoiceOf(84_746, 15_254, true))).toBe('intra');
    expect(invoiceSupply(invoiceOf(84_746, 15_254, false))).toBe('inter');
    expect(invoiceSupply(invoiceOf(100_000, 0, true))).toBe('inter');
  });
});

describe('splitCredit (golden cases)', () => {
  // INR 1,000.00 = 84746 taxable + 15254 GST (18 %).
  const intra = invoiceOf(84_746, 15_254, true);
  const inter = invoiceOf(84_746, 15_254, false);

  it('a full refund reproduces the invoice split exactly (intra and inter)', () => {
    expect(splitCredit(intra, 0, 100_000)).toEqual({
      amountPaise: 100_000,
      taxablePaise: 84_746,
      gstPaise: 15_254,
      cgstPaise: 7_627,
      sgstPaise: 7_627,
      igstPaise: 0,
      supply: 'intra',
    });
    expect(splitCredit(inter, 0, 100_000)).toEqual({
      amountPaise: 100_000,
      taxablePaise: 84_746,
      gstPaise: 15_254,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 15_254,
      supply: 'inter',
    });
  });

  it('a half refund is proportional (intra: CGST = floor, SGST = the rest)', () => {
    expect(splitCredit(intra, 0, 50_000)).toMatchObject({
      taxablePaise: 42_373,
      gstPaise: 7_627,
      cgstPaise: 3_813,
      sgstPaise: 3_814,
    });
  });

  it('rounds half-up: 15254 x 1 / 100000 -> 0 paise, 15254 x 3 / 100000 -> 0, x 4 -> 1 (0.61)', () => {
    expect(splitCredit(intra, 0, 3).gstPaise).toBe(0);
    expect(splitCredit(intra, 0, 4).gstPaise).toBe(1);
    // exact .5: invoice 10 paise tax over a 100 paise total, a 5 paise refund owes 0.5 -> 1
    expect(splitCredit(invoiceOf(90, 10, false), 0, 5)).toMatchObject({
      gstPaise: 1,
      taxablePaise: 4,
      igstPaise: 1,
    });
  });

  it('a refund of one paisa never produces a negative part', () => {
    const s = splitCredit(intra, 0, 1);
    expect(s).toMatchObject({ amountPaise: 1, gstPaise: 0, taxablePaise: 1, cgstPaise: 0 });
  });

  it('three uneven partial refunds sum EXACTLY to the invoice (taxable, GST, CGST, SGST)', () => {
    const parts = [33_333, 33_333, 33_334];
    let credited = 0;
    const out = parts.map((p) => {
      const s = splitCredit(intra, credited, p);
      credited += p;
      return s;
    });
    const sum = (k: 'taxablePaise' | 'gstPaise' | 'cgstPaise' | 'sgstPaise' | 'amountPaise') =>
      out.reduce((a, s) => a + s[k], 0);
    expect(sum('amountPaise')).toBe(100_000);
    expect(sum('taxablePaise')).toBe(84_746);
    expect(sum('gstPaise')).toBe(15_254);
    expect(sum('cgstPaise')).toBe(7_627);
    expect(sum('sgstPaise')).toBe(7_627);
    // each note is within one paisa of its exact share
    for (const [i, s] of out.entries()) {
      expect(Math.abs(s.gstPaise - (15_254 * parts[i]!) / 100_000)).toBeLessThan(1);
    }
  });

  it('property: any cut of any invoice sums to the invoice, every part is >= 0, each note carries its own invariants', () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let round = 0; round < 300; round++) {
      const total = 100 + rnd(5_000_000);
      const gst = rnd(Math.floor(total / 3));
      const isIntra = rnd(2) === 0;
      const inv = invoiceOf(total - gst, gst, isIntra);
      let remaining = total;
      let credited = 0;
      const acc = { taxable: 0, gst: 0, cgst: 0, sgst: 0, igst: 0 };
      while (remaining > 0) {
        const amount = rnd(3) === 0 ? remaining : 1 + rnd(remaining);
        const s = splitCredit(inv, credited, amount);
        expect(s.taxablePaise + s.gstPaise).toBe(amount);
        expect(s.cgstPaise + s.sgstPaise + s.igstPaise).toBe(s.gstPaise);
        for (const v of [s.taxablePaise, s.gstPaise, s.cgstPaise, s.sgstPaise, s.igstPaise]) {
          expect(v).toBeGreaterThanOrEqual(0);
        }
        acc.taxable += s.taxablePaise;
        acc.gst += s.gstPaise;
        acc.cgst += s.cgstPaise;
        acc.sgst += s.sgstPaise;
        acc.igst += s.igstPaise;
        credited += amount;
        remaining -= amount;
      }
      expect(acc).toEqual({
        taxable: inv.taxablePaise,
        gst: inv.gstPaise,
        cgst: inv.cgstPaise,
        sgst: inv.sgstPaise,
        igst: inv.igstPaise,
      });
    }
  });

  it('refuses amounts that would take the credit above the invoice, or zero / negative amounts', () => {
    expect(() => splitCredit(intra, 0, 100_001)).toThrow(RangeError);
    expect(() => splitCredit(intra, 60_000, 40_001)).toThrow(RangeError);
    expect(() => splitCredit(intra, 0, 0)).toThrow(RangeError);
    expect(() => splitCredit(intra, -1, 10)).toThrow(RangeError);
  });

  it('follows the invoice supply, not the caller: a stored IGST invoice never becomes CGST+SGST', () => {
    expect(splitCredit(inter, 0, 25_000)).toMatchObject({
      supply: 'inter',
      cgstPaise: 0,
      sgstPaise: 0,
    });
  });
});

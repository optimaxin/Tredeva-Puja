import { isIntraState, splitGst } from './gst.js';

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

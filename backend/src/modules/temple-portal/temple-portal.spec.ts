import { createTemplePortalKit } from './testing/kit.js';
import { codeOf, seedTemple } from './testing/fixtures.js';
import { RANGE, scenario } from './testing/scenario.js';

describe('stats (SQL-shaped numbers, IST days, one temple only)', () => {
  it('counts only paid offerings and confirmed bookings in the IST range, and reports refunds separately', async () => {
    const { k, a } = await scenario();
    const o = await k.stats.overview(a.scope, { ...RANGE, compare: false });
    expect(o.range).toEqual(RANGE);
    expect(o.chadawa).toEqual({
      receivedCount: 3,
      offeringPaise: 200_200,
      transferredPaise: 50_100,
      pendingTransferPaise: 50_100,
      failedTransferCount: 1,
      reversedPaise: 50_100,
      refundedCount: 1,
      refundedPaise: 50_100,
      avgOfferingPaise: 66_733,
      uniqueDevotees: 2,
    });
    expect(o.pujas).toEqual({
      bookingsConfirmed: 1,
      grossPaise: 110_000,
      commissionPaise: 11_000,
      netPaise: 99_000,
      seatsSold: 1,
      seatsOffered: 50,
      fillRateBps: 200,
      cancelledCount: 1,
      refundedPaise: 110_000,
    });
    // S1 and S3 are upcoming (S2 is cancelled); one confirmed seat on them.
    expect(o.upcoming).toEqual({ slots: 2, seatsBooked: 1 });
    expect('previous' in o).toBe(false);
  });

  it('the day turns at midnight IST: 23:59 IST and 00:00 IST land on different days', async () => {
    const { k, a } = await scenario();
    const day = await k.stats.timeseries(a.scope, {
      ...RANGE,
      metric: 'chadawa_offering',
      bucket: 'day',
    });
    expect(day.points.map((p) => p.bucket)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
    ]);
    expect(day.points.map((p) => p.value)).toEqual([50_100, 50_100, 100_000, 0, 0, 0, 0]);
    // A single IST day that only contains the late-night offering, then only the midnight one.
    const lateNight = await k.stats.overview(a.scope, {
      from: '2026-12-01',
      to: '2026-12-01',
      compare: false,
    });
    expect(lateNight.chadawa.receivedCount).toBe(1);
    const midnight = await k.stats.overview(a.scope, {
      from: '2026-12-02',
      to: '2026-12-02',
      compare: false,
    });
    expect(midnight.chadawa.receivedCount).toBe(1);
  });

  it('compare=true returns the previous period of the same length', async () => {
    const { k, a } = await scenario();
    const o = await k.stats.overview(a.scope, { ...RANGE, compare: true });
    expect(o.previous?.range).toEqual({ from: '2026-11-24', to: '2026-11-30' });
    expect(o.previous?.chadawa).toMatchObject({
      receivedCount: 1,
      offeringPaise: 50_100,
      transferredPaise: 50_100,
    });
    expect(o.previous?.pujas.bookingsConfirmed).toBe(0);
  });

  it('time series: zero-filled day / week / month buckets for every metric', async () => {
    const { k, a } = await scenario();
    const q = (
      metric: 'chadawa_offering' | 'chadawa_count' | 'puja_bookings' | 'puja_gross',
      bucket: 'day' | 'week' | 'month',
    ) => k.stats.timeseries(a.scope, { ...RANGE, metric, bucket }).then((r) => r.points);
    expect((await q('chadawa_count', 'day')).map((p) => p.value)).toEqual([1, 1, 1, 0, 0, 0, 0]);
    expect(await q('chadawa_offering', 'week')).toEqual([
      { bucket: '2026-11-30', value: 200_200 },
      { bucket: '2026-12-07', value: 0 },
    ]);
    expect(await q('chadawa_offering', 'month')).toEqual([
      { bucket: '2026-12-01', value: 200_200 },
    ]);
    expect((await q('puja_bookings', 'day')).map((p) => p.value)).toEqual([0, 1, 0, 0, 0, 0, 0]);
    expect((await q('puja_gross', 'day')).map((p) => p.value)).toEqual([0, 110_000, 0, 0, 0, 0, 0]);
  });

  it('per offering and per puja breakdowns (shares in basis points, fill rate)', async () => {
    const { k, a, A } = await scenario();
    const offerings = await k.stats.offerings(a.scope, RANGE);
    expect(offerings.items).toEqual([
      {
        offeringId: A.fixed.id,
        name: 'Prasad seva',
        nameHi: 'प्रसाद सेवा',
        count: 2,
        offeringPaise: 100_200,
        shareBps: 5005,
        avgPaise: 50_100,
        isActive: true,
      },
      {
        offeringId: A.custom.id,
        name: 'Daan',
        nameHi: 'दान',
        count: 1,
        offeringPaise: 100_000,
        shareBps: 4995,
        avgPaise: 100_000,
        isActive: true,
      },
    ]);
    const pujas = await k.stats.pujas(a.scope, RANGE);
    expect(pujas.items).toEqual([
      {
        templePujaId: A.puja.id,
        name: 'Satyanarayan Katha',
        nameHi: 'सत्यनारायण कथा',
        bookings: 1,
        grossPaise: 110_000,
        seatsSold: 1,
        seatsOffered: 50,
        fillRateBps: 200,
        isActive: true,
      },
    ]);
  });

  it("another temple's activity never appears (B has its own numbers)", async () => {
    const { k, b2user } = await scenario();
    const o = await k.stats.overview(b2user.scope, { ...RANGE, compare: false });
    expect(o.chadawa).toMatchObject({ receivedCount: 1, offeringPaise: 50_100, uniqueDevotees: 1 });
    expect(o.pujas).toMatchObject({
      bookingsConfirmed: 1,
      grossPaise: 110_000,
      commissionPaise: 0,
      netPaise: 110_000,
    });
    const empty = createTemplePortalKit();
    const lone = await seedTemple(empty);
    const who = empty.portalUser(lone.temple.id);
    const none = await empty.stats.overview(who.scope, { ...RANGE, compare: false });
    expect(none.chadawa).toMatchObject({
      receivedCount: 0,
      offeringPaise: 0,
      avgOfferingPaise: 0,
      uniqueDevotees: 0,
    });
    expect(none.pujas).toMatchObject({ bookingsConfirmed: 0, seatsOffered: 0, fillRateBps: 0 });
  });

  it('refuses a range over 366 days (422) and a reversed range (400); the default is the last 30 days', async () => {
    const { k, a } = await scenario();
    expect(
      await codeOf(
        k.stats.overview(a.scope, { from: '2025-01-01', to: '2026-12-07', compare: false }),
      ),
    ).toBe('RANGE_TOO_LARGE');
    expect(
      await codeOf(
        k.stats.overview(a.scope, { from: '2026-12-07', to: '2026-12-01', compare: false }),
      ),
    ).toBe('VALIDATION_ERROR');
    const d = await k.stats.overview(a.scope, { compare: false });
    expect(d.range).toEqual({ from: '2026-11-02', to: '2026-12-01' }); // clock is 05:30 IST on 1 Dec
  });
});

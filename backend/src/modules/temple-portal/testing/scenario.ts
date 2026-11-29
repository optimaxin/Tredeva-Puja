import { createTemplePortalKit } from './kit.js';
import { DAY, addSlot, confirmedBooking, paidOffering, seedTemple } from './fixtures.js';

/**
 * The reference scenario for the numbers (the opt-in Postgres spec test/temple-portal-db.e2e-spec.ts seeds the SAME facts
 * with SQL and expects the SAME numbers). Range 2026-12-01 .. 2026-12-07 (IST); kit clock 2026-12-01T00:00Z = 05:30 IST.
 *
 * Temple A (commission 10%): chadawa
 *   t1 paid  501.00  captured 2026-12-01T18:29Z (= 1 Dec 23:59 IST)  transfer processed   devotee u1
 *   t2 paid  501.00  captured 2026-12-01T18:30Z (= 2 Dec 00:00 IST)  transfer pending     devotee u1
 *   t3 paid 1000.00  captured 2026-12-03T10:00Z                      transfer failed      devotee u2
 *   t4 refunded 501  captured 2026-12-04T10:00Z                      reversed 501         devotee u2
 *   t5 paid  501.00  captured 2026-11-30T18:29Z (= 30 Nov 23:59 IST) OUT of range         devotee u1
 *   t6 created (never paid)                                          never counts
 * Temple A puja (INR 1,100, commission 11,000, net 99,000): slot S1 (50 seats, 3 Dec), S2 cancelled (30 seats, in range),
 *   S3 outside the range; bookings b1 confirmed (captured 2 Dec), b2 refunded (captured 3 Dec).
 * Temple B has a paid offering and a booking in the same range: it must never show up in A's numbers.
 */
export async function scenario() {
  const k = createTemplePortalKit();
  const A = await seedTemple(k, { commissionBps: 1000 });
  const B = await seedTemple(k);
  const [u1, u2, u3] = [k.user(), k.user(), k.user()];

  const t1 = await paidOffering(k, u1, A.fixed, {
    capturedAt: new Date('2026-12-01T18:29:00Z'),
    transferStatus: 'processed',
  });
  const t2 = await paidOffering(k, u1, A.fixed, {
    capturedAt: new Date('2026-12-01T18:30:00Z'),
    transferStatus: 'pending',
  });
  const t3 = await paidOffering(k, u2, A.custom, {
    amountPaise: 100_000,
    capturedAt: new Date('2026-12-03T10:00:00Z'),
    transferStatus: 'failed',
  });
  const t4 = await paidOffering(k, u2, A.fixed, {
    capturedAt: new Date('2026-12-04T10:00:00Z'),
    status: 'refunded',
    transferStatus: 'reversed',
    transferReversedPaise: 50_100,
    refundedPaise: 53_000,
  });
  const t5 = await paidOffering(k, u1, A.fixed, {
    capturedAt: new Date('2026-11-30T18:29:00Z'),
    transferStatus: 'processed',
  });
  const quote = await k.chadawa.quote(u1, { templeId: A.temple.id, offeringId: A.fixed.id });
  await k.chadawa.pay(u1, quote.quoteId); // an order, never captured: status 'created'
  const tb = await paidOffering(k, u3, B.fixed, { capturedAt: new Date('2026-12-02T10:00:00Z') });

  const s1 = await addSlot(k, A.puja.id, 2 * DAY);
  const s2 = await addSlot(k, A.puja.id, 3 * DAY, 30);
  k.pujasRepo.slots.get(s2.id)!.status = 'cancelled';
  const s3 = await addSlot(k, A.puja.id, 20 * DAY);
  const b1 = await confirmedBooking(k, u1, s1.id, { capturedAt: new Date('2026-12-02T05:00:00Z') });
  const b2 = await confirmedBooking(k, u2, s1.id, {
    capturedAt: new Date('2026-12-03T05:00:00Z'),
    status: 'refunded',
    refundedPaise: 110_000,
    transferReversedPaise: 99_000,
    transferStatus: 'reversed',
  });
  const sb = await addSlot(k, B.puja.id, 2 * DAY);
  const bb = await confirmedBooking(k, u3, sb.id, { capturedAt: new Date('2026-12-02T05:00:00Z') });

  const a = k.portalUser(A.temple.id, 'owner');
  const b = k.portalUser(B.temple.id, 'owner');
  return {
    k,
    A,
    B,
    t: { t1, t2, t3, t4, t5, tb },
    s: { s1, s2, s3, sb },
    b: { b1, b2, bb },
    a,
    b2user: b,
  };
}

export const RANGE = { from: '2026-12-01', to: '2026-12-07' };

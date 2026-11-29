import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { EXPORT_MAX_ROWS } from './constants.js';
import type { BookingsListQuery, ChadawaListQuery } from './dto/schemas.js';
import {
  DAY,
  HOUR,
  addSlot,
  codeOf,
  confirmedBooking,
  paidOffering,
  seedTemple,
} from './testing/fixtures.js';
import { createTemplePortalKit } from './testing/kit.js';
import { RANGE, scenario } from './testing/scenario.js';

const drain = async (s: Readable): Promise<string> => {
  let out = '';
  for await (const chunk of s) out += (chunk as Buffer).toString('utf8');
  return out;
};
const lines = (csv: string) =>
  csv
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter((l) => l !== '');

describe('identity', () => {
  it("shows the temple, the role and the temple's own commission, and nothing financial beyond that", async () => {
    const { k, a, A } = await scenario();
    const me = await k.read.me(a.scope);
    expect(me).toEqual({
      user: { id: a.user.id, displayName: 'Pt. Temple User', portalRole: 'owner' },
      temple: {
        id: A.temple.id,
        slug: A.temple.slug,
        name: A.temple.name,
        nameHi: A.temple.nameHi,
        city: 'Varanasi',
        state: 'Uttar Pradesh',
        status: 'active',
        bookable: true,
        commissionBps: 1000,
      },
      linkedAccountStatus: 'activated',
    });
    expect(JSON.stringify(me)).not.toMatch(/acc_|providerAccount|bank|legalName|registration/i);
  });

  it('bookable follows the linked account; a temple with none says not_started', async () => {
    const { k, a, A } = await scenario();
    k.templeRepo.linked.get(A.temple.id)!.status = 'suspended';
    const me = await k.read.me(a.scope);
    expect(me.temple.bookable).toBe(false);
    expect(me.linkedAccountStatus).toBe('suspended');
    k.templeRepo.linked.delete(A.temple.id);
    expect((await k.read.me(a.scope)).linkedAccountStatus).toBe('not_started');
  });
});

describe('chadawa lists', () => {
  it("lists this temple's paid and refunded offerings newest first; unpaid and other temples never appear", async () => {
    const { k, a, t } = await scenario();
    const page = await k.read.listChadawa(a.scope, { limit: 50 });
    expect(page.items.map((i) => i.reference)).toEqual([
      t.t4.reference,
      t.t3.reference,
      t.t2.reference,
      t.t1.reference,
      t.t5.reference,
    ]);
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((i) => i.reference)).not.toContain(t.tb.reference);
  });

  it('shows names and amounts, and NOTHING private: no user, payment, provider, transfer or fee fields', async () => {
    const { k, a, t } = await scenario();
    const page = await k.read.listChadawa(a.scope, { limit: 50 });
    for (const item of page.items) {
      expect(Object.keys(item).sort()).toEqual(
        [
          'createdAt',
          'devoteeName',
          'id',
          'offeringName',
          'offeringNameHi',
          'offeringPaise',
          'paidAt',
          'receiptNumber',
          'reference',
          'refundedPaise',
          'sankalpNames',
          'status',
          'transferStatus',
        ].sort(),
      );
    }
    const refunded = page.items.find((i) => i.reference === t.t4.reference)!;
    // The temple's share of a refund is the OFFERING; the fee was never its money.
    expect(refunded).toMatchObject({
      status: 'refunded',
      refundedPaise: 50_100,
      offeringPaise: 50_100,
    });
    const text = JSON.stringify(page) + JSON.stringify(await k.read.getChadawa(a.scope, t.t1.id));
    for (const secret of [
      t.t1.providerOrderId,
      t.t1.userId,
      t.t1.transferAccountId,
      t.t1.quoteId,
      'feePaise',
      'totalPaise',
      'provider',
      'transferId',
      'email',
      'phone',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('filters by status, transfer status, offering, IST dates and a search (reference prefix or part of a name)', async () => {
    const { k, a, A, t } = await scenario();
    const refs = async (q: Partial<ChadawaListQuery>) =>
      (await k.read.listChadawa(a.scope, { limit: 50, ...q })).items.map((i) => i.reference);
    expect(await refs({ status: 'refunded' })).toEqual([t.t4.reference]);
    expect(await refs({ transferStatus: 'failed' })).toEqual([t.t3.reference]);
    expect(await refs({ offeringId: A.custom.id })).toEqual([t.t3.reference]);
    expect(await refs({ from: '2026-12-02', to: '2026-12-03' })).toEqual([
      t.t3.reference,
      t.t2.reference,
    ]);
    expect(await refs({ q: t.t1.reference.slice(0, 5).toLowerCase() })).toContain(t.t1.reference);
    k.chadawaRepo.transactions.get(t.t2.id)!.devoteeName = 'Meenakshi Iyer';
    expect(await refs({ q: 'meenak' })).toEqual([t.t2.reference]);
    expect(await refs({ q: 'zzzz-nobody' })).toEqual([]);
    expect(
      await codeOf(
        k.read.listChadawa(a.scope, { limit: 50, from: '2024-01-01', to: '2026-12-07' }),
      ),
    ).toBe('RANGE_TOO_LARGE');
  });

  it('pages with a cursor without skipping or repeating a row, and refuses a made-up cursor', async () => {
    const { k, a } = await scenario();
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const p = await k.read.listChadawa(a.scope, { limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...p.items.map((x) => x.id));
      if (!p.nextCursor) break;
      cursor = p.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(await codeOf(k.read.listChadawa(a.scope, { limit: 2, cursor: 'not-a-cursor!' }))).toBe(
      'INVALID_CURSOR',
    );
    expect(
      await codeOf(
        k.read.listChadawa(a.scope, {
          limit: 2,
          cursor: Buffer.from('{"x":1}').toString('base64url'),
        }),
      ),
    ).toBe('INVALID_CURSOR');
  });

  it("detail: own paid offering yes; another temple's, an unpaid one or an unknown id are all 404", async () => {
    const { k, a, t } = await scenario();
    expect((await k.read.getChadawa(a.scope, t.t1.id)).reference).toBe(t.t1.reference);
    expect(await codeOf(k.read.getChadawa(a.scope, t.tb.id))).toBe('CHADAWA_NOT_FOUND');
    const created = [...k.chadawaRepo.transactions.values()].find((x) => x.status === 'created')!;
    expect(await codeOf(k.read.getChadawa(a.scope, created.id))).toBe('CHADAWA_NOT_FOUND');
    expect(await codeOf(k.read.getChadawa(a.scope, randomUUID()))).toBe('CHADAWA_NOT_FOUND');
  });

  it('receipt: only for this temple, only when it exists', async () => {
    const { k, a, t } = await scenario();
    expect(await codeOf(k.read.receipt(a.scope, t.t1.id))).toBe('RECEIPT_NOT_AVAILABLE');
    await k.receipts.generate(t.t1.id);
    const r = await k.read.receipt(a.scope, t.t1.id);
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(r.filename).toMatch(/^TR-\d{4}-\d{2}-\d{6}\.pdf$/);
    await k.receipts.generate(t.tb.id);
    expect(await codeOf(k.read.receipt(a.scope, t.tb.id))).toBe('CHADAWA_NOT_FOUND');
    const created = [...k.chadawaRepo.transactions.values()].find((x) => x.status === 'created')!;
    expect(await codeOf(k.read.receipt(a.scope, created.id))).toBe('CHADAWA_NOT_FOUND');
    expect((await k.read.getChadawa(a.scope, t.t1.id)).receipt.available).toBe(true);
  });
});

describe('bookings, slots, rosters, pujas and offerings', () => {
  it("lists captured bookings of this temple only, with the temple's money columns and no private data", async () => {
    const { k, a, b } = await scenario();
    const page = await k.read.listBookings(a.scope, { limit: 50 });
    expect(page.items.map((i) => i.reference)).toEqual([b.b2.reference, b.b1.reference]);
    const item = page.items[1]!;
    expect(item).toMatchObject({
      pricePaise: 110_000,
      commissionPaise: 11_000,
      netPaise: 99_000,
      status: 'confirmed',
      viewingMode: 'live',
      pujaName: 'Satyanarayan Katha',
      devoteeName: 'Asha Verma',
      transferStatus: 'pending',
    });
    expect(Object.keys(item).sort()).toEqual(
      [
        'commissionPaise',
        'createdAt',
        'devoteeName',
        'id',
        'netPaise',
        'paidAt',
        'pricePaise',
        'pujaName',
        'pujaNameHi',
        'reference',
        'sankalpNames',
        'slotId',
        'slotStartsAt',
        'status',
        'templePujaId',
        'transferStatus',
        'viewingMode',
      ].sort(),
    );
    const text = JSON.stringify(page);
    for (const secret of [
      b.b1.userId,
      b.b1.providerOrderId ?? 'none',
      b.b1.transferAccountId ?? 'none',
      'streamUrl',
      'holdExpiresAt',
      'email',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(page.items.map((i) => i.reference)).not.toContain(b.bb.reference);
  });

  it('an unpaid hold is not listed; filters by status, puja, slot and date', async () => {
    const { k, a, A, s, b } = await scenario();
    const held = await k.bookings.book(k.user(), s.s1.id, { viewingMode: 'live' });
    const refs = async (q: Partial<BookingsListQuery>) =>
      (await k.read.listBookings(a.scope, { limit: 50, ...q })).items.map((i) => i.reference);
    expect(await refs({})).not.toContain(held.reference);
    expect(await refs({ status: 'refunded' })).toEqual([b.b2.reference]);
    expect(await refs({ pujaId: A.puja.id, slotId: s.s1.id })).toHaveLength(2);
    expect(await refs({ slotId: s.s3.id })).toEqual([]);
    expect(await refs({ from: '2026-12-03', to: '2026-12-03' })).toEqual([b.b2.reference]);
    expect(await refs({ q: b.b1.reference.slice(0, 4) })).toContain(b.b1.reference);
  });

  it('slots: default window is the next 60 days, filters, seats and link flags (never the links)', async () => {
    const { k, a, A, s } = await scenario();
    k.pujasRepo.slots.get(s.s1.id)!.streamUrl = 'https://www.youtube.com/embed/dQw4w9WgXcQ';
    const all = (await k.read.listSlots(a.scope, {})).items;
    expect(all.map((x) => x.id)).toEqual([s.s1.id, s.s2.id, s.s3.id]);
    const first = all[0]!;
    expect(first).toMatchObject({
      pujaName: 'Satyanarayan Katha',
      capacity: 50,
      status: 'open',
      hasStream: true,
      hasRecording: false,
      templePujaId: A.puja.id,
    });
    expect(JSON.stringify(all)).not.toContain('youtube');
    expect(
      (await k.read.listSlots(a.scope, { status: 'cancelled' })).items.map((x) => x.id),
    ).toEqual([s.s2.id]);
    expect(
      (
        await k.read.listSlots(a.scope, { pujaId: A.puja.id, from: '2026-12-15', to: '2026-12-31' })
      ).items.map((x) => x.id),
    ).toEqual([s.s3.id]);
    expect((await k.read.listSlots(a.scope, {})).items.map((x) => x.id)).not.toContain(s.sb.id);
  });

  it('slots: says when the window held more slots than the 500 returned', async () => {
    const { k, a, s } = await scenario();
    expect((await k.read.listSlots(a.scope, {})).truncated).toBe(false);
    const base = k.pujasRepo.slots.get(s.s1.id)!;
    for (let i = 0; i < 500; i++) {
      const id = randomUUID();
      k.pujasRepo.slots.set(id, {
        ...base,
        id,
        startsAt: new Date(base.startsAt.getTime() + (i + 1) * 60_000),
      });
    }
    const page = await k.read.listSlots(a.scope, { from: '2026-12-01', to: '2026-12-31' });
    expect(page.items).toHaveLength(500);
    expect(page.truncated).toBe(true);
  });

  it("roster: confirmed attendees only, names for the puja and nothing else; another temple's slot is a 404", async () => {
    const { k, a, s, b } = await scenario();
    const r = await k.read.roster(a.scope, s.s1.id);
    expect(r.totalConfirmed).toBe(1);
    expect(r.attendees).toEqual([
      {
        reference: b.b1.reference,
        devoteeName: 'Asha Verma',
        sankalpNames: 'Asha Verma',
        viewingMode: 'live',
        status: 'confirmed',
      },
    ]);
    expect(r.slot.id).toBe(s.s1.id);
    expect(await codeOf(k.read.roster(a.scope, s.sb.id))).toBe('TEMPLE_SLOT_NOT_FOUND');
    expect(await codeOf(k.read.roster(a.scope, randomUUID()))).toBe('TEMPLE_SLOT_NOT_FOUND');
  });

  it('pujas and offerings come with upcoming slot counts and pending requests on them', async () => {
    const { k, a, A, s } = await scenario();
    await k.requests.create(
      a.scope,
      {
        kind: 'puja_change_price',
        targetId: A.puja.id,
        payload: { pricePaise: 120_000 },
        reason: 'Costs went up',
      },
      { requestId: null, ip: null },
    );
    await k.requests.create(
      a.scope,
      { kind: 'slot_cancel', targetId: s.s3.id, payload: {}, reason: 'Priest unavailable' },
      { requestId: null, ip: null },
    );
    const pujas = (await k.read.listPujas(a.scope)).items;
    expect(pujas).toHaveLength(1);
    expect(pujas[0]).toMatchObject({
      id: A.puja.id,
      pricePaise: 110_000,
      capacity: 50,
      isActive: true,
      upcomingSlots: 2,
    });
    expect(pujas[0]!.pendingRequests.map((p) => p.kind)).toEqual(['puja_change_price']);
    const slots = (await k.read.listSlots(a.scope, {})).items;
    expect(slots.find((x) => x.id === s.s3.id)!.pendingRequests.map((p) => p.kind)).toEqual([
      'slot_cancel',
    ]);
    const offerings = (await k.read.listOfferings(a.scope)).items;
    expect(offerings.map((o) => o.id).sort()).toEqual([A.fixed.id, A.custom.id].sort());
    expect(offerings.every((o) => o.pendingRequests.length === 0)).toBe(true);
  });
});

describe('settlements', () => {
  it('gives the temple its own view: offering as gross, commission, net, and the state of each transfer', async () => {
    const { k, a } = await scenario();
    const s = await k.read.settlementStatement(a.scope, RANGE);
    // paid offerings t1 (processed) t2 (pending) t3 (failed) + confirmed booking b1 (pending); the refunded ones are lines only.
    expect(s.totals).toEqual({
      grossPaise: 50_100 + 50_100 + 100_000 + 110_000,
      commissionPaise: 11_000,
      netPaise: 50_100 + 50_100 + 100_000 + 99_000,
      processedPaise: 50_100,
      pendingPaise: 50_100 + 99_000,
      failedPaise: 100_000,
      reversedPaise: 50_100 + 99_000,
    });
    expect(s.lines).toHaveLength(6);
    const chadawa = s.lines.find(
      (l) => l.kind === 'chadawa' && l.status === 'paid' && l.transferStatus === 'processed',
    )!;
    expect(chadawa).toMatchObject({ grossPaise: 50_100, commissionPaise: 0, netPaise: 50_100 });
    // The convenience fee is Trideva's and is nowhere in the temple's statement.
    expect(JSON.stringify(s)).not.toMatch(/fee|retained|providerOrderId|userId/i);
  });

  it('is limited to 92 days like the admin report, and never includes another temple', async () => {
    const { k, a, b2user, t } = await scenario();
    expect(
      await codeOf(k.read.settlementStatement(a.scope, { from: '2026-06-01', to: '2026-12-07' })),
    ).toBe('RANGE_TOO_LARGE');
    const other = await k.read.settlementStatement(b2user.scope, RANGE);
    expect(other.lines.map((l) => l.reference)).toContain(t.tb.reference);
    const mine = await k.read.settlementStatement(a.scope, RANGE);
    expect(mine.lines.map((l) => l.reference)).not.toContain(t.tb.reference);
  });
});

describe('exports (CSV)', () => {
  const meta = { requestId: 'req-1', ip: '203.0.113.9' };

  it('chadawa: BOM, CRLF, header, one row per offering in range, file name from the temple slug', async () => {
    const { k, a, A, t } = await scenario();
    const f = await k.exports.chadawa(a.scope, RANGE, meta);
    expect(f.filename).toBe(`tredeva-${A.temple.slug}-chadawa-2026-12-01_2026-12-07.csv`);
    const csv = await drain(f.stream);
    expect(csv.startsWith('﻿reference,created_at_ist,paid_at_ist,offering,offering_paise')).toBe(
      true,
    );
    const rows = lines(csv);
    expect(rows).toHaveLength(1 + 4); // t4, t3, t2, t1 (t5 is before the range)
    expect(rows[1]).toContain(t.t4.reference);
    expect(rows.join('\n')).not.toContain(t.tb.reference);
    expect(rows[4]).toContain('2026-12-01T23:59:00+05:30');
    // audited
    expect(k.portalRepo.audits.at(-1)).toMatchObject({
      actorId: a.user.id,
      action: 'temple_portal.export',
      after: { what: 'chadawa', rows: 4 },
    });
  });

  it('is formula-injection safe: a devotee name that starts like a formula is prefixed', async () => {
    const { k, a, t } = await scenario();
    k.chadawaRepo.transactions.get(t.t1.id)!.devoteeName = '=HYPERLINK("http://evil","click")';
    k.chadawaRepo.transactions.get(t.t2.id)!.sankalpNames = '+91 98 -x';
    k.chadawaRepo.transactions.get(t.t3.id)!.devoteeName = '@SUM(1)';
    k.chadawaRepo.transactions.get(t.t4.id)!.devoteeName = '-2+3';
    const csv = await drain((await k.exports.chadawa(a.scope, RANGE, meta)).stream);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect(csv).toContain(`'+91 98 -x`);
    expect(csv).toContain(`'@SUM(1)`);
    expect(csv).toContain(`'-2+3`);
    expect(csv).not.toMatch(/,=HYPERLINK|,@SUM|,-2\+3|,\+91/);
  });

  it("bookings, settlements and roster exports have the right header and only this temple's rows", async () => {
    const { k, a, s, b } = await scenario();
    const bookings = lines(await drain((await k.exports.bookings(a.scope, RANGE, meta)).stream));
    expect(bookings[0]).toContain('reference,created_at_ist,puja,slot_starts_at_ist,viewing_mode');
    expect(bookings).toHaveLength(3);
    expect(bookings.join('\n')).not.toContain(b.bb.reference);
    const sett = await k.exports.settlements(a.scope, RANGE, meta);
    expect(sett.filename).toMatch(/-settlements-2026-12-01_2026-12-07\.csv$/);
    expect(lines(await drain(sett.stream))).toHaveLength(1 + 6);
    const roster = await k.exports.roster(a.scope, s.s1.id, meta);
    expect(roster.filename).toMatch(/-roster-2026-12-03_2026-12-03\.csv$/);
    const rows = lines(await drain(roster.stream));
    expect(rows[0]).toBe('reference,devotee_name,sankalp_names,viewing_mode,status');
    expect(rows).toHaveLength(2);
    expect(await codeOf(k.exports.roster(a.scope, s.sb.id, meta))).toBe('TEMPLE_SLOT_NOT_FOUND');
  });

  it('answers 413 EXPORT_TOO_LARGE before sending anything when there are more than 50,000 rows', async () => {
    const { k, a, t } = await scenario();
    const base = k.chadawaRepo.transactions.get(t.t1.id)!;
    for (let i = 0; i < EXPORT_MAX_ROWS; i++) {
      const id = randomUUID();
      k.chadawaRepo.transactions.set(id, { ...base, id, reference: `TC-X${i}` });
    }
    expect(await codeOf(k.exports.chadawa(a.scope, RANGE, meta))).toBe('EXPORT_TOO_LARGE');
    // a shorter period is fine
    const f = await k.exports.chadawa(a.scope, { from: '2026-12-03', to: '2026-12-03' }, meta);
    expect(lines(await drain(f.stream))).toHaveLength(2);
  });

  it('a long export is streamed page by page without losing or repeating a row', async () => {
    const { k, a, t } = await scenario();
    const base = k.chadawaRepo.transactions.get(t.t1.id)!;
    for (let i = 0; i < 2_500; i++) {
      const id = randomUUID();
      k.chadawaRepo.transactions.set(id, {
        ...base,
        id,
        reference: `TC-S${String(i).padStart(4, '0')}`,
        capturedAt: new Date(base.capturedAt!.getTime() + 60_000 + (i % 7) * 1000),
      });
    }
    const csv = await drain((await k.exports.chadawa(a.scope, RANGE, meta)).stream);
    const refs = lines(csv)
      .slice(1)
      .map((l) => l.split(',')[0]!);
    expect(refs).toHaveLength(2_504);
    expect(new Set(refs).size).toBe(2_504);
  });
});

describe('time zones of the lists', () => {
  it('a date filter is an IST day: 23:59 IST is in, 00:00 IST the next day is out', async () => {
    const { k, a, t } = await scenario();
    const refs = async (day: string) =>
      (await k.read.listChadawa(a.scope, { limit: 50, from: day, to: day })).items.map(
        (i) => i.reference,
      );
    expect(await refs('2026-12-01')).toEqual([t.t1.reference]);
    expect(await refs('2026-12-02')).toEqual([t.t2.reference]);
    void DAY;
    void HOUR;
    void addSlot;
    void confirmedBooking;
    void paidOffering;
    void seedTemple;
    void createTemplePortalKit;
  });
});

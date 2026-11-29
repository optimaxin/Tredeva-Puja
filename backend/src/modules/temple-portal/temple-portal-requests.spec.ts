import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { MAX_PENDING_REQUESTS } from './constants.js';
import { DAY, HOUR, addSlot, codeOf, confirmedBooking, seedTemple } from './testing/fixtures.js';
import { ADMIN_USER, createTemplePortalKit } from './testing/kit.js';

const meta = { requestId: 'req-7', ip: '203.0.113.77' };
const admin = ADMIN_USER;

async function world() {
  const k = createTemplePortalKit();
  const A = await seedTemple(k);
  const B = await seedTemple(k);
  const C = await k.bookableTemple(); // a temple with offerings but no puja yet
  const a = k.portalUser(A.temple.id, 'manager');
  const a2 = k.portalUser(A.temple.id, 'manager');
  const owner = k.portalUser(A.temple.id, 'owner');
  const viewer = k.portalUser(A.temple.id, 'viewer');
  const b = k.portalUser(B.temple.id, 'owner');
  const c = k.portalUser(C.temple.id, 'owner');
  const slotA = await addSlot(k, A.puja.id, 2 * DAY, 40);
  const slotB = await addSlot(k, B.puja.id, 2 * DAY, 40);
  return { k, A, B, C, a, a2, owner, viewer, b, c, slotA, slotB };
}
type World = Awaited<ReturnType<typeof world>>;

const file = (
  w: World,
  who: { scope: World['a']['scope'] },
  kind: string,
  payload: Record<string, unknown>,
  targetId?: string,
  reason = 'Because the temple decided so',
) =>
  w.k.requests.create(
    who.scope,
    { kind, payload, reason, ...(targetId ? { targetId } : {}) } as never,
    meta,
  );
const approve = (w: World, id: string, note?: string) =>
  w.k.requests.approve(admin, id, note ? { note } : {}, meta);
const reject = (w: World, id: string, note = 'Not this time') =>
  w.k.requests.reject(admin, id, { note }, meta);
const decidedRows = (w: World) =>
  w.k.repo.outbox.filter((o) => o.topic === 'temple-portal.request-decided');
const filedRows = (w: World) =>
  w.k.repo.outbox.filter((o) => o.topic === 'temple-portal.request-filed');

describe('filing a request', () => {
  it('files each kind pending, with a label of what it is about, an audit row and a "filed" job', async () => {
    const w = await world();
    const { k, A, a, slotA } = w;
    const r1 = await file(w, a, 'offering_change_amount', { amountPaise: 60_000 }, A.fixed.id);
    expect(r1).toMatchObject({
      kind: 'offering_change_amount',
      targetType: 'offering',
      targetId: A.fixed.id,
      targetLabel: 'Prasad seva',
      status: 'pending',
      requestedByName: 'Pt. Temple User',
      decisionNote: null,
      decidedAt: null,
      payload: { amountPaise: 60_000 },
    });
    const r2 = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    expect(r2.targetLabel).toBe('Satyanarayan Katha');
    const r3 = await file(w, a, 'slot_cancel', {}, slotA.id);
    expect(r3).toMatchObject({ targetType: 'slot', targetId: slotA.id });
    expect(r3.targetLabel).toMatch(/^Satyanarayan Katha 2026-12-03 \d\d:\d\d IST$/);
    const r4 = await file(w, a, 'profile_change', { description: 'An old temple on the ghats' });
    expect(r4).toMatchObject({ targetType: null, targetId: null, targetLabel: null });
    const r5 = await file(w, a, 'offering_create', {
      slug: 'vastra',
      name: 'Vastra seva',
      amountPaise: 110_000,
    });
    expect(r5.payload).toMatchObject({ slug: 'vastra', name: 'Vastra seva', amountPaise: 110_000 });
    expect(filedRows(w)).toHaveLength(5);
    expect(filedRows(w)[0]!.dedupeKey).toBe(`temple-request-filed:${r1.id}`);
    const audit = k.portalRepo.audits.find((x) => x.action === 'temple_portal.request.create')!;
    expect(audit).toMatchObject({
      actorId: a.user.id,
      targetType: 'temple_change_request',
      requestId: 'req-7',
    });
    expect(audit.after).toMatchObject({
      kind: 'offering_change_amount',
      status: 'pending',
      templeId: A.temple.id,
    });
  });

  it('validates the payload with the SAME rules as the admin endpoints (strict, per kind)', async () => {
    const w = await world();
    const { A, slotA } = w;
    const bad = async (kind: string, payload: Record<string, unknown>, target?: string) =>
      codeOf(file(w, w.a, kind, payload, target));
    expect(await bad('offering_change_amount', { amountPaise: 0 }, A.fixed.id)).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      await bad('offering_change_amount', { amountPaise: 5_000, minPaise: 1 }, A.fixed.id),
    ).toBe('VALIDATION_ERROR');
    expect(await bad('offering_change_amount', { amountPaise: null }, A.fixed.id)).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      await bad(
        'offering_change_amount',
        { amountPaise: null, minPaise: 9_000, maxPaise: 1_000 },
        A.fixed.id,
      ),
    ).toBe('VALIDATION_ERROR');
    expect(await bad('offering_change_amount', { price: 3 }, A.fixed.id)).toBe('VALIDATION_ERROR');
    expect(await bad('offering_change_amount', {}, A.fixed.id)).toBe('VALIDATION_ERROR');
    expect(await bad('puja_change_price', { pricePaise: 99 }, A.puja.id)).toBe('VALIDATION_ERROR');
    expect(await bad('puja_change_price', { pricePaise: 120_000.5 }, A.puja.id)).toBe(
      'VALIDATION_ERROR',
    );
    expect(await bad('slot_cancel', { why: 'x' }, slotA.id)).toBe('VALIDATION_ERROR');
    expect(await bad('profile_change', {})).toBe('VALIDATION_ERROR');
    expect(await bad('profile_change', { images: ['http://insecure.example/a.jpg'] })).toBe(
      'VALIDATION_ERROR',
    );
    expect(await bad('profile_change', { commissionBps: 0 })).toBe('VALIDATION_ERROR'); // never via the portal
    expect(await bad('profile_change', { name: 'Renamed temple' })).toBe('VALIDATION_ERROR');
    expect(await bad('offering_create', { slug: 'Bad Slug', name: 'x', amountPaise: 100 })).toBe(
      'VALIDATION_ERROR',
    );
    expect(await bad('offering_create', { slug: 'ok-slug', name: 'x' })).toBe('VALIDATION_ERROR'); // custom needs min and max
    expect(
      await bad('puja_create', {
        pujaTypeId: A.puja.pujaTypeId,
        pricePaise: 50,
        viewingModes: ['live'],
        capacity: 1,
      }),
    ).toBe('VALIDATION_ERROR');
    expect(
      await bad('puja_create', {
        pujaTypeId: 'nope',
        pricePaise: 5_000,
        viewingModes: ['live'],
        capacity: 1,
      }),
    ).toBe('VALIDATION_ERROR');
  });

  it('the target follows the kind: required where it names something, forbidden where it does not', async () => {
    const w = await world();
    const { A } = w;
    expect(await codeOf(file(w, w.a, 'puja_change_price', { pricePaise: 5_000 }))).toBe(
      'VALIDATION_ERROR',
    );
    expect(await codeOf(file(w, w.a, 'profile_change', { description: 'x' }, A.puja.id))).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      await codeOf(
        file(w, w.a, 'offering_create', { slug: 'a-b', name: 'n', amountPaise: 100 }, A.fixed.id),
      ),
    ).toBe('VALIDATION_ERROR');
  });

  it("another temple's offering, puja or slot is a 404; a started or cancelled slot is SLOT_NOT_EDITABLE", async () => {
    const w = await world();
    const { k, B, a, slotA, slotB } = w;
    expect(
      await codeOf(file(w, a, 'offering_change_amount', { amountPaise: 5_000 }, B.fixed.id)),
    ).toBe('OFFERING_NOT_FOUND');
    expect(await codeOf(file(w, a, 'puja_change_price', { pricePaise: 5_000 }, B.puja.id))).toBe(
      'TEMPLE_PUJA_NOT_FOUND',
    );
    expect(await codeOf(file(w, a, 'slot_cancel', {}, slotB.id))).toBe('TEMPLE_SLOT_NOT_FOUND');
    expect(await codeOf(file(w, a, 'slot_cancel', {}, randomUUID()))).toBe('TEMPLE_SLOT_NOT_FOUND');
    k.pujasRepo.slots.get(slotA.id)!.status = 'cancelled';
    expect(await codeOf(file(w, a, 'slot_cancel', {}, slotA.id))).toBe('SLOT_NOT_EDITABLE');
    const late = await addSlot(k, w.A.puja.id, HOUR);
    await k.advance(2 * HOUR);
    expect(await codeOf(file(w, a, 'slot_cancel', {}, late.id))).toBe('SLOT_NOT_EDITABLE');
    expect(k.portalRepo.requests.size).toBe(0);
  });

  it('refuses at filing what is already impossible: a taken slug, a puja already offered', async () => {
    const w = await world();
    const { A } = w;
    expect(
      await codeOf(
        file(w, w.a, 'offering_create', {
          slug: 'prasad',
          name: 'Another prasad',
          amountPaise: 100_00,
        }),
      ),
    ).toBe('OFFERING_SLUG_TAKEN');
    expect(
      await codeOf(
        file(w, w.a, 'puja_create', {
          pujaTypeId: A.puja.pujaTypeId,
          pricePaise: 5_000,
          viewingModes: ['live'],
          capacity: 5,
        }),
      ),
    ).toBe('TEMPLE_PUJA_EXISTS');
  });

  it('one pending request per kind and target, and at most 20 pending per temple', async () => {
    const w = await world();
    const { k, A, a, a2 } = w;
    await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    expect(await codeOf(file(w, a2, 'puja_change_price', { pricePaise: 130_000 }, A.puja.id))).toBe(
      'TEMPLE_REQUEST_DUPLICATE',
    );
    await file(w, a, 'profile_change', { description: 'one' });
    expect(await codeOf(file(w, a, 'profile_change', { description: 'two' }))).toBe(
      'TEMPLE_REQUEST_DUPLICATE',
    );
    // fill up to the cap with distinct slots
    for (let i = 0; i < MAX_PENDING_REQUESTS - 2; i++) {
      const slot = await addSlot(k, A.puja.id, (10 + i) * DAY, 5);
      await file(w, a, 'slot_cancel', {}, slot.id);
    }
    expect([...k.portalRepo.requests.values()].filter((r) => r.status === 'pending')).toHaveLength(
      MAX_PENDING_REQUESTS,
    );
    const extra = await addSlot(k, A.puja.id, 40 * DAY, 5);
    expect(await codeOf(file(w, a, 'slot_cancel', {}, extra.id))).toBe('TEMPLE_REQUEST_LIMIT');
    // the cap is per temple: another temple is not affected
    expect((await file(w, w.b, 'profile_change', { description: 'b' })).status).toBe('pending');
  });
});

describe('reading and withdrawing', () => {
  it("lists only this temple's requests, newest first, by status; another temple's is a 404", async () => {
    const w = await world();
    const { k, A, a, b } = w;
    const r1 = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    k.time.now = new Date(k.time.now.getTime() + 1000);
    const r2 = await file(w, a, 'profile_change', { description: 'x' });
    await file(w, b, 'profile_change', { description: 'b' });
    const list = await k.requests.list(a.scope, { limit: 20 });
    expect(list.items.map((r) => r.id)).toEqual([r2.id, r1.id]);
    expect((await k.requests.list(a.scope, { limit: 20, status: 'approved' })).items).toEqual([]);
    expect((await k.requests.get(a.scope, r1.id)).id).toBe(r1.id);
    const theirs = [...k.portalRepo.requests.values()].find((r) => r.templeId !== A.temple.id)!;
    expect(await codeOf(k.requests.get(a.scope, theirs.id))).toBe('TEMPLE_REQUEST_NOT_FOUND');
    expect(await codeOf(k.requests.withdraw(a.scope, theirs.id, meta))).toBe(
      'TEMPLE_REQUEST_NOT_FOUND',
    );
    expect(await codeOf(k.requests.get(a.scope, randomUUID()))).toBe('TEMPLE_REQUEST_NOT_FOUND');
  });

  it('a manager withdraws their own pending request, an owner any; a decided one cannot be withdrawn', async () => {
    const w = await world();
    const { k, A, a, a2, owner } = w;
    const mine = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    expect(await codeOf(k.requests.withdraw(a2.scope, mine.id, meta))).toBe('FORBIDDEN');
    const out = await k.requests.withdraw(a.scope, mine.id, meta);
    expect(out).toMatchObject({ status: 'withdrawn', decidedAt: k.clock().toISOString() });
    expect(k.portalRepo.audits.at(-1)).toMatchObject({
      actorId: a.user.id,
      action: 'temple_portal.request.withdraw',
    });
    expect(await codeOf(k.requests.withdraw(a.scope, mine.id, meta))).toBe(
      'TEMPLE_REQUEST_NOT_PENDING',
    );
    // a withdrawn request frees the (kind, target) slot for a new one, and cannot be approved
    const again = await file(w, a, 'puja_change_price', { pricePaise: 125_000 }, A.puja.id);
    expect(await codeOf(approve(w, mine.id))).toBe('TEMPLE_REQUEST_NOT_PENDING');
    // an owner withdraws a manager's request
    expect((await k.requests.withdraw(owner.scope, again.id, meta)).status).toBe('withdrawn');
    // decided: not withdrawable
    const r = await file(w, a, 'profile_change', { description: 'x' });
    await reject(w, r.id);
    expect(await codeOf(k.requests.withdraw(a.scope, r.id, meta))).toBe(
      'TEMPLE_REQUEST_NOT_PENDING',
    );
  });
});

describe('admin: approving applies the change through the existing admin services', () => {
  it('offering_change_amount: a fixed amount becomes the new amount (min = max = amount); a custom one gets a new range', async () => {
    const w = await world();
    const { k, A, a } = w;
    const r = await file(w, a, 'offering_change_amount', { amountPaise: 60_100 }, A.fixed.id);
    const done = await approve(w, r.id, 'Approved by the trust office');
    expect(done).toMatchObject({
      status: 'approved',
      decisionNote: 'Approved by the trust office',
      templeId: A.temple.id,
      templeName: A.temple.name,
      decidedBy: admin.id,
    });
    expect(done.appliedAt).not.toBeNull();
    expect(await k.chadawaRepo.findOffering(A.fixed.id)).toMatchObject({
      amountPaise: 60_100,
      minPaise: 60_100,
      maxPaise: 60_100,
    });
    const r2 = await file(
      w,
      a,
      'offering_change_amount',
      { amountPaise: null, minPaise: 20_000, maxPaise: 5_000_000 },
      A.custom.id,
    );
    await approve(w, r2.id);
    expect(await k.chadawaRepo.findOffering(A.custom.id)).toMatchObject({
      amountPaise: null,
      minPaise: 20_000,
      maxPaise: 5_000_000,
    });
    // the admin's own audit rows (same as when an admin edits it) next to the request decision
    expect(
      k.chadawaRepo.audits.some(
        (x) => x.action === 'chadawa.offering.update' && x.actorId === admin.id,
      ),
    ).toBe(true);
    expect(
      k.portalRepo.audits.some(
        (x) => x.action === 'temple_portal.request.approve' && x.actorId === admin.id,
      ),
    ).toBe(true);
  });

  it('puja_change_price, puja_create and profile_change', async () => {
    const w = await world();
    const { k, A, C, a, c } = w;
    const price = await file(w, a, 'puja_change_price', { pricePaise: 125_000 }, A.puja.id);
    await approve(w, price.id);
    expect((await k.pujasRepo.findPuja(A.puja.id))!.pricePaise).toBe(125_000);
    const create = await file(w, c, 'puja_create', {
      pujaTypeId: k.puja.id,
      pricePaise: 90_000,
      viewingModes: ['live', 'recording'],
      capacity: 25,
      description: 'New puja',
    });
    await approve(w, create.id);
    const made = (await k.pujasRepo.listPujas(C.temple.id))[0]!;
    expect(made).toMatchObject({
      pricePaise: 90_000,
      capacity: 25,
      viewingModes: ['live', 'recording'],
      isActive: true,
      name: 'Satyanarayan Katha',
    });
    const profile = await file(w, a, 'profile_change', {
      description: 'A refreshed description',
      descriptionHi: 'नया विवरण',
    });
    await approve(w, profile.id);
    expect(await k.templeRepo.findTemple(A.temple.id)).toMatchObject({
      description: 'A refreshed description',
      descriptionHi: 'नया विवरण',
    });
  });

  it('offering_create creates the offering; the temple is told by e-mail afterwards', async () => {
    const w = await world();
    const { k, A, a } = w;
    const r = await file(w, a, 'offering_create', {
      slug: 'vastra-seva',
      name: 'Vastra seva',
      nameHi: 'वस्त्र सेवा',
      amountPaise: 110_100,
    });
    await approve(w, r.id);
    const created = (await k.chadawaRepo.listOfferings(A.temple.id)).find(
      (o) => o.slug === 'vastra-seva',
    )!;
    expect(created).toMatchObject({
      name: 'Vastra seva',
      amountPaise: 110_100,
      minPaise: 110_100,
      maxPaise: 110_100,
      isActive: true,
    });
    expect(decidedRows(w)).toHaveLength(1);
  });

  it('slot_cancel cancels the slot and refunds every confirmed booking through the existing refund path', async () => {
    const w = await world();
    const { k, a, slotA } = w;
    const [u1, u2] = [k.user(), k.user()];
    const b1 = await confirmedBooking(k, u1, slotA.id);
    const b2 = await confirmedBooking(k, u2, slotA.id);
    await k.pump(); // transfers, confirmations
    const r = await file(w, a, 'slot_cancel', {}, slotA.id, 'The priest is unwell');
    await approve(w, r.id);
    expect(k.pujasRepo.slots.get(slotA.id)!.status).toBe('cancelled');
    expect(
      k.repo.outbox.filter((o) => o.topic === 'temple-portal.slot-cancel-refund'),
    ).toHaveLength(2);
    // The queue carries the refunds out: reversal first, then the refund.
    await k.pump();
    for (const b of [b1, b2]) {
      const row = k.pujasRepo.bookings.get(b.id)!;
      expect(row.status).toBe('refunded');
      expect(row.transferStatus).toBe('reversed');
      expect(row.refundedPaise).toBe(110_000);
      expect(row.refundedBy).toBe(admin.id);
    }
    expect(k.pujasRepo.slots.get(slotA.id)!.booked).toBe(0);
    // a second pass 20 minutes later is a harmless no-op
    await k.advance(25 * 60_000);
    expect(k.pujasRepo.bookings.get(b1.id)!.status).toBe('refunded');
    // the temple itself has no way to refund: it can only file the request
    expect(Object.keys(k.requests)).not.toContain('refund');
  });

  it('a refund that fails makes the job throw so the queue retries; the retry refunds the rest and never twice', async () => {
    const w = await world();
    const { k, a, slotA } = w;
    const b1 = await confirmedBooking(k, k.user(), slotA.id);
    const b2 = await confirmedBooking(k, k.user(), slotA.id);
    const r = await file(w, a, 'slot_cancel', {}, slotA.id);
    await approve(w, r.id);
    const real = k.refunds.refund.bind(k.refunds);
    let failures = 1;
    let calls = 0;
    k.refunds.refund = (...args: Parameters<typeof real>) => {
      calls++;
      if (failures-- > 0) return Promise.reject(new Error('gateway down'));
      return real(...args);
    };
    await expect(k.jobs.slotCancelRefund(slotA.id, admin.id)).rejects.toThrow('1 refund(s)');
    const states = [b1, b2].map((b) => k.pujasRepo.bookings.get(b.id)!.status).sort();
    expect(states).toEqual(['confirmed', 'refunded']);
    await expect(k.jobs.slotCancelRefund(slotA.id, admin.id)).resolves.toEqual({
      refunded: 1,
      failed: 0,
    });
    expect([b1, b2].map((b) => k.pujasRepo.bookings.get(b.id)!.status)).toEqual([
      'refunded',
      'refunded',
    ]);
    expect(calls).toBe(3); // 2 in the first pass, only the unrefunded one in the retry
    await expect(k.jobs.slotCancelRefund(slotA.id, admin.id)).resolves.toEqual({
      refunded: 0,
      failed: 0,
    });
  });

  it('a seat paid after the cancel is refunded by the second pass', async () => {
    const w = await world();
    const { k, a, slotA } = w;
    const u = k.user();
    const held = await k.bookings.book(u, slotA.id, { viewingMode: 'live' });
    const r = await file(w, a, 'slot_cancel', {}, slotA.id);
    await approve(w, r.id);
    await k.pump(); // first pass: nothing confirmed yet
    expect(k.pujasRepo.bookings.get(held.id)!.status).toBe('held');
    const p = await k.pay(u, held.id);
    await k.bookings.verify(u, {
      bookingId: held.id,
      razorpayOrderId: p.order.orderId,
      razorpayPaymentId: p.payment.paymentId,
      razorpaySignature: p.signature,
    });
    expect(k.pujasRepo.bookings.get(held.id)!.status).toBe('confirmed');
    await k.advance(25 * 60_000);
    expect(k.pujasRepo.bookings.get(held.id)!.status).toBe('refunded');
  });
});

describe('admin: the approval is validated again and is all-or-nothing', () => {
  const stillPending = (w: World, id: string) => {
    expect(w.k.portalRepo.requests.get(id)!).toMatchObject({
      status: 'pending',
      appliedAt: null,
      decidedAt: null,
    });
    expect(w.k.portalRepo.audits.some((x) => x.action === 'temple_portal.request.approve')).toBe(
      false,
    );
    expect(decidedRows(w)).toHaveLength(0);
  };

  it('a slug taken since filing: 409 TEMPLE_REQUEST_NOT_APPLICABLE and the request stays pending', async () => {
    const w = await world();
    const { k, A, a } = w;
    const r = await file(w, a, 'offering_create', {
      slug: 'vastra',
      name: 'Vastra',
      amountPaise: 110_000,
    });
    await k.offeringsAdmin.create(
      admin,
      A.temple.id,
      { slug: 'vastra', name: 'Taken meanwhile', amountPaise: 1_000 },
      meta,
    );
    const before = (await k.chadawaRepo.listOfferings(A.temple.id)).length;
    expect(await codeOf(approve(w, r.id))).toBe('TEMPLE_REQUEST_NOT_APPLICABLE');
    expect((await k.chadawaRepo.listOfferings(A.temple.id)).length).toBe(before);
    stillPending(w, r.id);
    // the admin can then reject it instead
    expect((await reject(w, r.id, 'Slug already used')).status).toBe('rejected');
  });

  it('a deleted target, a started slot, an already cancelled slot and a tampered payload are all not applicable', async () => {
    const w = await world();
    const { k, A, C, a, c, slotA } = w;
    // offering deleted since filing
    const extra = await k.offeringsAdmin.create(
      admin,
      A.temple.id,
      { slug: 'to-delete', name: 'Gone soon', amountPaise: 5_000 },
      meta,
    );
    const r1 = await file(w, a, 'offering_change_amount', { amountPaise: 6_000 }, extra.id);
    await k.offeringsAdmin.remove(admin, A.temple.id, extra.id, meta);
    expect(await codeOf(approve(w, r1.id))).toBe('TEMPLE_REQUEST_NOT_APPLICABLE');
    // puja deleted since filing (C's puja has no slots, so it can be deleted)
    const puja = await k.admin.createPuja(
      admin,
      C.temple.id,
      {
        pujaTypeId: k.puja.id,
        pricePaise: 90_000,
        viewingModes: ['live'],
        capacity: 9,
        description: null,
        isActive: true,
      },
      meta,
    );
    const r2 = await file(w, c, 'puja_change_price', { pricePaise: 95_000 }, puja.id);
    await k.admin.deletePuja(admin, C.temple.id, puja.id, meta);
    expect(await codeOf(approve(w, r2.id))).toBe('TEMPLE_REQUEST_NOT_APPLICABLE');
    // slot already cancelled / started
    const r3 = await file(w, a, 'slot_cancel', {}, slotA.id);
    k.pujasRepo.slots.get(slotA.id)!.status = 'cancelled';
    expect(await codeOf(approve(w, r3.id))).toBe('TEMPLE_REQUEST_NOT_APPLICABLE');
    k.pujasRepo.slots.get(slotA.id)!.status = 'open';
    await k.advance(2 * DAY + HOUR);
    const err = await approve(w, r3.id).catch(
      (e: { getResponse(): { details?: { reason?: string } } }) => e.getResponse(),
    );
    expect((err as { details?: { reason?: string } }).details?.reason).toBe('slot_started');
    expect(k.pujasRepo.slots.get(slotA.id)!.status).toBe('open');
    // a payload that no longer validates (tampered at rest)
    const r4 = await file(w, a, 'profile_change', { description: 'ok' });
    k.portalRepo.requests.get(r4.id)!.payload = { commissionBps: 0 };
    expect(await codeOf(approve(w, r4.id))).toBe('TEMPLE_REQUEST_NOT_APPLICABLE');
    for (const id of [r1.id, r2.id, r3.id, r4.id])
      expect(k.portalRepo.requests.get(id)!.status).toBe('pending');
    expect(decidedRows(w)).toHaveLength(0);
  });

  it('two admins approving at once apply the change exactly once', async () => {
    const w = await world();
    const { k, A, a } = w;
    const r = await file(w, a, 'offering_create', {
      slug: 'once',
      name: 'Once',
      amountPaise: 10_000,
    });
    const results = await Promise.allSettled([
      approve(w, r.id),
      approve(w, r.id),
      approve(w, r.id),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const codes = results.flatMap((x) =>
      x.status === 'rejected'
        ? [((x.reason as HttpException).getResponse() as { code: string }).code]
        : [],
    );
    expect(codes).toEqual(['TEMPLE_REQUEST_NOT_PENDING', 'TEMPLE_REQUEST_NOT_PENDING']);
    expect(
      (await k.chadawaRepo.listOfferings(A.temple.id)).filter((o) => o.slug === 'once'),
    ).toHaveLength(1);
    expect(decidedRows(w)).toHaveLength(1);
  });

  it('a decided request cannot be decided again; an unknown id is a 404', async () => {
    const w = await world();
    const r = await file(w, w.a, 'profile_change', { description: 'x' });
    await approve(w, r.id);
    expect(await codeOf(approve(w, r.id))).toBe('TEMPLE_REQUEST_NOT_PENDING');
    expect(await codeOf(reject(w, r.id))).toBe('TEMPLE_REQUEST_NOT_PENDING');
    expect(await codeOf(approve(w, randomUUID()))).toBe('TEMPLE_REQUEST_NOT_FOUND');
    expect(await codeOf(reject(w, randomUUID()))).toBe('TEMPLE_REQUEST_NOT_FOUND');
  });
});

describe('admin: the inbox and rejecting', () => {
  it("lists every temple's requests (pending oldest first, the rest newest first), filtered by status and temple", async () => {
    const w = await world();
    const { k, A, B, a, b } = w;
    const r1 = await file(w, a, 'profile_change', { description: 'a' });
    k.time.now = new Date(k.time.now.getTime() + 1000);
    const r2 = await file(w, b, 'profile_change', { description: 'b' });
    k.time.now = new Date(k.time.now.getTime() + 1000);
    const r3 = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    expect(
      (await k.requests.adminList({ status: 'pending', limit: 20 })).items.map((r) => r.id),
    ).toEqual([r1.id, r2.id, r3.id]);
    expect((await k.requests.adminList({ limit: 20 })).items.map((r) => r.id)).toEqual([
      r3.id,
      r2.id,
      r1.id,
    ]);
    expect(
      (await k.requests.adminList({ templeId: B.temple.id, limit: 20 })).items.map((r) => r.id),
    ).toEqual([r2.id]);
    const first = await k.requests.adminList({ status: 'pending', limit: 2 });
    expect(first.nextCursor).not.toBeNull();
    const second = await k.requests.adminList({
      status: 'pending',
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.items.map((r) => r.id)).toEqual([r3.id]);
    const one = await k.requests.adminGet(r2.id);
    expect(one).toMatchObject({
      id: r2.id,
      templeId: B.temple.id,
      templeName: B.temple.name,
      requestedByName: 'Pt. Temple User',
      decidedByName: null,
    });
    expect(await codeOf(k.requests.adminGet(randomUUID()))).toBe('TEMPLE_REQUEST_NOT_FOUND');
  });

  it('a rejection stores who, when and why, changes nothing, and queues the e-mail', async () => {
    const w = await world();
    const { k, A, a } = w;
    const r = await file(w, a, 'puja_change_price', { pricePaise: 190_000 }, A.puja.id);
    const out = await reject(w, r.id, 'The price is out of the allowed range');
    expect(out).toMatchObject({
      status: 'rejected',
      decisionNote: 'The price is out of the allowed range',
      decidedBy: admin.id,
      appliedAt: null,
    });
    expect((await k.pujasRepo.findPuja(A.puja.id))!.pricePaise).toBe(110_000);
    expect(k.portalRepo.audits.at(-1)).toMatchObject({
      actorId: admin.id,
      action: 'temple_portal.request.reject',
    });
    expect(decidedRows(w)).toHaveLength(1);
    // the same (kind, target) can be filed again afterwards
    expect((await file(w, a, 'puja_change_price', { pricePaise: 115_000 }, A.puja.id)).status).toBe(
      'pending',
    );
  });
});

describe('notifications', () => {
  it('admins are notified when a request is filed (every admin and every staff member with temples.manage)', async () => {
    const w = await world();
    const { k, A, a } = w;
    const adminRow = k.identity.users.seedUser('adm-1', ['customer', 'admin']);
    const staffRow = k.identity.users.seedUser('staff-1', ['customer', 'staff']);
    k.identity.users.seedStaff(staffRow.id, ['temples.manage']);
    const other = k.identity.users.seedUser('staff-2', ['customer', 'staff']);
    k.identity.users.seedStaff(other.id, ['hiring.view']);
    const r = await file(
      w,
      a,
      'puja_change_price',
      { pricePaise: 120_000 },
      A.puja.id,
      'SECRET REASON TEXT',
    );
    await k.pump();
    const notes = k.notificationsRepo.notifications.filter(
      (n) => n.template === 'temple_request_filed',
    );
    expect(new Set(notes.map((n) => n.userId))).toEqual(new Set([adminRow.id, staffRow.id]));
    expect(notes[0]!.data).toMatchObject({
      requestId: r.id,
      templeNameEn: A.temple.name,
      kindEn: 'puja price change',
    });
    expect(JSON.stringify(notes)).not.toContain('SECRET REASON');
    // a retried job does not notify twice
    await k.jobs.requestFiled(r.id);
    expect(
      k.notificationsRepo.notifications.filter((n) => n.template === 'temple_request_filed'),
    ).toHaveLength(2);
  });

  it('nobody is notified for a request that was withdrawn before the job ran', async () => {
    const w = await world();
    const { k, A, a } = w;
    k.identity.users.seedUser('adm-1', ['customer', 'admin']);
    const r = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    await k.requests.withdraw(a.scope, r.id, meta);
    await k.pump();
    expect(
      k.notificationsRepo.notifications.filter((n) => n.template === 'temple_request_filed'),
    ).toHaveLength(0);
  });

  it('the requester gets a plain-text, bilingual e-mail when it is decided: no HTML, no links, no credentials', async () => {
    const w = await world();
    const { k, A, a } = w;
    const approved = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    await approve(w, approved.id, 'Welcome to the new price');
    const rejected = await file(w, a, 'profile_change', { description: 'x' });
    await reject(w, rejected.id, 'Please send a clearer photo');
    await k.pump();
    const mails = k.recorder.sent.filter((m) => m.to.address === a.email);
    expect(mails).toHaveLength(2);
    const [m1, m2] = mails;
    expect(m1!.subject).toContain('Request approved');
    expect(m1!.text).toContain('puja price change');
    expect(m1!.text).toContain('Welcome to the new price');
    expect(m1!.text).toContain('नमस्ते');
    expect(m2!.subject).toContain('not approved');
    expect(m2!.text).toContain('Please send a clearer photo');
    for (const m of mails) {
      expect(m.html).toBeUndefined();
      expect(m.text).not.toMatch(/https?:\/\/|password|passwd|SECRET/i);
    }
  });

  it('a failing mail provider is retried, a user with no e-mail on file is skipped', async () => {
    const w = await world();
    const { k, A, a } = w;
    k.recorder.failNext = 1;
    const r = await file(w, a, 'puja_change_price', { pricePaise: 120_000 }, A.puja.id);
    await approve(w, r.id);
    await k.pump();
    expect(k.recorder.sent.filter((m) => m.to.address === a.email)).toHaveLength(0);
    await k.advance(60_000);
    expect(k.recorder.sent.filter((m) => m.to.address === a.email)).toHaveLength(1);
    k.identity.store.users.find((u) => u.id === w.a2.user.id)!.emailEnc = null;
    const r2 = await file(w, w.a2, 'profile_change', { description: 'y' });
    await approve(w, r2.id);
    await k.pump();
    expect(k.recorder.sent.filter((m) => m.to.address === w.a2.email)).toHaveLength(0);
  });
});

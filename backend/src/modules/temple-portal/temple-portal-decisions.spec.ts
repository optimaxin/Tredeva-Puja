import { randomUUID } from 'node:crypto';
import { DAY, HOUR, addSlot, codeOf, confirmedBooking, seedTemple } from './testing/fixtures.js';
import { createTemplePortalKit } from './testing/kit.js';

const meta = { requestId: 'req-9', ip: '203.0.113.50' };
const EMBED = 'https://www.youtube.com/embed/dQw4w9WgXcQ';

async function world() {
  const k = createTemplePortalKit();
  const A = await seedTemple(k);
  const B = await seedTemple(k);
  const a = k.portalUser(A.temple.id, 'manager');
  const b = k.portalUser(B.temple.id, 'manager');
  const slotA = await addSlot(k, A.puja.id, 2 * DAY, 40);
  const slotB = await addSlot(k, B.puja.id, 2 * DAY, 40);
  return { k, A, B, a, b, slotA, slotB };
}

describe('direct decisions: offerings', () => {
  it('pauses and resumes an offering and edits its display text, audited under the temple user', async () => {
    const { k, A, a } = await world();
    const paused = await k.decisions.patchOffering(a.scope, A.fixed.id, { isActive: false }, meta);
    expect(paused.isActive).toBe(false);
    expect(
      (await k.chadawaRepo.listOfferings(A.temple.id, { activeOnly: true })).map((o) => o.id),
    ).toEqual([A.custom.id]);
    const edited = await k.decisions.patchOffering(
      a.scope,
      A.fixed.id,
      {
        isActive: true,
        name: 'Prasad seva (new)',
        nameHi: 'नया प्रसाद',
        description: 'Laddu prasad',
        descriptionHi: null,
      },
      meta,
    );
    expect(edited).toMatchObject({
      isActive: true,
      name: 'Prasad seva (new)',
      nameHi: 'नया प्रसाद',
      description: 'Laddu prasad',
      descriptionHi: null,
    });
    // the amount is NOT something the temple can change directly
    expect(edited.amountPaise).toBe(50_100);
    const audits = k.chadawaRepo.audits.filter((x) => x.action === 'temple_portal.offering.update');
    expect(audits).toHaveLength(2);
    expect(audits[1]).toMatchObject({
      actorId: a.user.id,
      targetType: 'chadawa_offering',
      targetId: A.fixed.id,
      requestId: 'req-9',
      ip: '203.0.113.50',
    });
    // before / after are visible to the admin (the redactor blanks `name*`, so the text travels as `title`)
    expect(audits[1]!.before).toMatchObject({
      templeId: A.temple.id,
      title: 'Prasad seva',
      isActive: false,
    });
    expect(audits[1]!.after).toMatchObject({
      title: 'Prasad seva (new)',
      titleHi: 'नया प्रसाद',
      description: 'Laddu prasad',
    });
  });

  it("another temple's offering is a 404 and stays untouched", async () => {
    const { k, B, a } = await world();
    expect(
      await codeOf(k.decisions.patchOffering(a.scope, B.fixed.id, { isActive: false }, meta)),
    ).toBe('OFFERING_NOT_FOUND');
    expect(
      await codeOf(k.decisions.patchOffering(a.scope, randomUUID(), { isActive: false }, meta)),
    ).toBe('OFFERING_NOT_FOUND');
    expect((await k.chadawaRepo.findOffering(B.fixed.id))!.isActive).toBe(true);
    expect(k.chadawaRepo.audits.some((x) => x.action === 'temple_portal.offering.update')).toBe(
      false,
    );
  });
});

describe('direct decisions: pujas and slots', () => {
  it('pausing a puja stops new bookings but never touches the existing ones', async () => {
    const { k, A, a, slotA } = await world();
    const u = k.user();
    const done = await confirmedBooking(k, u, slotA.id);
    const out = await k.decisions.patchPuja(a.scope, A.puja.id, { isActive: false }, meta);
    expect(out).toMatchObject({ id: A.puja.id, isActive: false, upcomingSlots: 1 });
    expect(await codeOf(k.bookings.book(k.user(), slotA.id, { viewingMode: 'live' }))).toBe(
      'TEMPLE_SLOT_NOT_FOUND',
    );
    expect(k.pujasRepo.bookings.get(done.id)!.status).toBe('confirmed');
    expect(
      (await k.decisions.patchPuja(a.scope, A.puja.id, { isActive: true }, meta)).isActive,
    ).toBe(true);
    expect(k.pujasRepo.audits.map((x) => x.action)).toContain('temple_portal.puja.update');
  });

  it("another temple's puja is a 404", async () => {
    const { k, B, a } = await world();
    expect(await codeOf(k.decisions.patchPuja(a.scope, B.puja.id, { isActive: false }, meta))).toBe(
      'TEMPLE_PUJA_NOT_FOUND',
    );
    expect((await k.pujasRepo.findPuja(B.puja.id))!.isActive).toBe(true);
  });

  it('creates a future slot (open, no links) and audits it; the public slot list shows it without a link', async () => {
    const { k, A, a } = await world();
    const startsAt = new Date(k.time.now.getTime() + 5 * DAY);
    const slot = await k.decisions.createSlot(
      a.scope,
      A.puja.id,
      { startsAt, endsAt: new Date(startsAt.getTime() + 2 * HOUR), capacity: 25 },
      meta,
    );
    expect(slot).toMatchObject({
      capacity: 25,
      booked: 0,
      status: 'open',
      hasStream: false,
      streamUrl: null,
      pujaName: 'Satyanarayan Katha',
    });
    expect(k.pujasRepo.audits.at(-1)).toMatchObject({
      actorId: a.user.id,
      action: 'temple_portal.slot.create',
      targetType: 'temple_puja_slot',
    });
  });

  it("refuses a slot in the past, over the puja capacity, overlapping another OPEN slot, or on another temple's puja", async () => {
    const { k, A, B, a, slotA } = await world();
    const mk = (offsetMs: number, capacity: number, lengthMs = 2 * HOUR) => {
      const startsAt = new Date(k.time.now.getTime() + offsetMs);
      return { startsAt, endsAt: new Date(startsAt.getTime() + lengthMs), capacity };
    };
    expect(await codeOf(k.decisions.createSlot(a.scope, A.puja.id, mk(-HOUR, 10), meta))).toBe(
      'VALIDATION_ERROR',
    );
    expect(await codeOf(k.decisions.createSlot(a.scope, A.puja.id, mk(3 * DAY, 51), meta))).toBe(
      'VALIDATION_ERROR',
    );
    // slotA starts at +2d for 2h: overlapping starts/ends/inside are all refused
    expect(
      await codeOf(k.decisions.createSlot(a.scope, A.puja.id, mk(2 * DAY + HOUR, 10), meta)),
    ).toBe('SLOT_OVERLAP');
    expect(
      await codeOf(k.decisions.createSlot(a.scope, A.puja.id, mk(2 * DAY - HOUR, 10), meta)),
    ).toBe('SLOT_OVERLAP');
    expect(
      await codeOf(
        k.decisions.createSlot(a.scope, A.puja.id, mk(2 * DAY - HOUR, 10, 6 * HOUR), meta),
      ),
    ).toBe('SLOT_OVERLAP');
    // back to back is fine
    expect(
      (await k.decisions.createSlot(a.scope, A.puja.id, mk(2 * DAY + 2 * HOUR, 10), meta)).status,
    ).toBe('open');
    // a CLOSED slot does not block
    await k.decisions.patchSlot(a.scope, slotA.id, { status: 'closed' }, meta);
    expect((await k.decisions.createSlot(a.scope, A.puja.id, mk(2 * DAY, 10), meta)).status).toBe(
      'open',
    );
    expect(await codeOf(k.decisions.createSlot(a.scope, B.puja.id, mk(9 * DAY, 10), meta))).toBe(
      'TEMPLE_PUJA_NOT_FOUND',
    );
  });

  it('changes capacity (never below the seats taken), closes and reopens a future slot', async () => {
    const { k, A, a, slotA } = await world();
    for (let i = 0; i < 3; i++) await confirmedBooking(k, k.user(), slotA.id);
    expect((await k.decisions.patchSlot(a.scope, slotA.id, { capacity: 3 }, meta)).capacity).toBe(
      3,
    );
    expect(await codeOf(k.decisions.patchSlot(a.scope, slotA.id, { capacity: 2 }, meta))).toBe(
      'SLOT_CAPACITY_BELOW_BOOKED',
    );
    expect(await codeOf(k.decisions.patchSlot(a.scope, slotA.id, { capacity: 51 }, meta))).toBe(
      'VALIDATION_ERROR',
    );
    const closed = await k.decisions.patchSlot(a.scope, slotA.id, { status: 'closed' }, meta);
    expect(closed.status).toBe('closed');
    // closed: no new booking, the three existing ones stay valid
    expect(
      await codeOf(k.bookings.book(k.user(), slotA.id, { viewingMode: 'live' })),
    ).toBeDefined();
    expect(
      [...k.pujasRepo.bookings.values()].filter(
        (b) => b.slotId === slotA.id && b.status === 'confirmed',
      ),
    ).toHaveLength(3);
    expect(
      await k.decisions.patchSlot(a.scope, slotA.id, { status: 'open', capacity: 10 }, meta),
    ).toMatchObject({ status: 'open', capacity: 10 });
    expect(k.pujasRepo.audits.filter((x) => x.action === 'temple_portal.slot.update')).toHaveLength(
      3,
    );
    void A;
  });

  it('a started slot only takes link changes; a cancelled slot takes nothing; cancelled cannot be set here', async () => {
    const { k, a, slotA } = await world();
    await k.advance(2 * DAY + HOUR); // the slot is running
    expect(await codeOf(k.decisions.patchSlot(a.scope, slotA.id, { status: 'closed' }, meta))).toBe(
      'SLOT_NOT_EDITABLE',
    );
    expect(await codeOf(k.decisions.patchSlot(a.scope, slotA.id, { capacity: 5 }, meta))).toBe(
      'SLOT_NOT_EDITABLE',
    );
    const rec = await k.decisions.patchSlot(
      a.scope,
      slotA.id,
      { recordingUrl: 'https://youtu.be/aBcDeFgHiJk' },
      meta,
    );
    expect(rec.recordingUrl).toBe('https://www.youtube.com/watch?v=aBcDeFgHiJk');
    k.pujasRepo.slots.get(slotA.id)!.status = 'cancelled';
    expect(await codeOf(k.decisions.patchSlot(a.scope, slotA.id, { streamUrl: EMBED }, meta))).toBe(
      'SLOT_NOT_EDITABLE',
    );
  });

  it('sets, replaces and clears the stream and recording links through the strict normaliser', async () => {
    const { k, a, slotA } = await world();
    const set = await k.decisions.patchSlot(
      a.scope,
      slotA.id,
      {
        streamUrl: 'https://youtu.be/dQw4w9WgXcQ?autoplay=1&t=3',
        recordingUrl: 'https://youtube.com/watch?v=aBcDeFgHiJk&list=x',
      },
      meta,
    );
    expect(set).toMatchObject({
      streamUrl: EMBED,
      recordingUrl: 'https://www.youtube.com/watch?v=aBcDeFgHiJk',
      hasStream: true,
      hasRecording: true,
    });
    for (const bad of [
      'javascript:alert(1)',
      'http://youtu.be/dQw4w9WgXcQ',
      'https://evil.example/embed/dQw4w9WgXcQ',
      'https://youtube.com.evil.example/embed/dQw4w9WgXcQ',
      'https://user@youtu.be/dQw4w9WgXcQ',
    ]) {
      expect(await codeOf(k.decisions.patchSlot(a.scope, slotA.id, { streamUrl: bad }, meta))).toBe(
        'STREAM_URL_REJECTED',
      );
    }
    expect((await k.pujasRepo.findSlot(slotA.id))!.streamUrl).toBe(EMBED); // a rejected link changed nothing
    const cleared = await k.decisions.patchSlot(
      a.scope,
      slotA.id,
      { streamUrl: null, recordingUrl: null },
      meta,
    );
    expect(cleared).toMatchObject({
      streamUrl: null,
      recordingUrl: null,
      hasStream: false,
      hasRecording: false,
    });
    // the audit never carries a link, only whether one is set
    const audits = k.pujasRepo.audits.filter((x) => x.action === 'temple_portal.slot.update');
    expect(JSON.stringify(audits)).not.toContain('youtube');
    expect(audits[0]!.after).toMatchObject({ hasStream: true, hasRecording: true });
  });

  it("another temple's slot is a 404 for every change", async () => {
    const { k, a, slotB } = await world();
    expect(await codeOf(k.decisions.patchSlot(a.scope, slotB.id, { status: 'closed' }, meta))).toBe(
      'TEMPLE_SLOT_NOT_FOUND',
    );
    expect(await codeOf(k.decisions.patchSlot(a.scope, randomUUID(), { capacity: 2 }, meta))).toBe(
      'TEMPLE_SLOT_NOT_FOUND',
    );
    expect((await k.pujasRepo.findSlot(slotB.id))!.status).toBe('open');
  });
});

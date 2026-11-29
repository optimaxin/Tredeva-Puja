import { SEAT_HOLD_MINUTES, STREAM_CLOSES_AFTER_MS, STREAM_OPENS_BEFORE_MS } from './constants.js';
import { visibleLinks } from './temple-puja-view.js';
import { ADMIN_USER, META, createTemplePujaKit } from './testing/kit.js';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const YT = 'https://youtu.be/dQw4w9WgXcQ';
const EMBED = 'https://www.youtube.com/embed/dQw4w9WgXcQ';
const REC = 'https://www.youtube.com/watch?v=aBcDeFgHiJk';

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};

describe('admin: temple pujas and slots', () => {
  it('creates a puja from a catalog type (names copied), refuses a duplicate and an unknown type', async () => {
    const k = createTemplePujaKit();
    const temple = k.temples.seedBookable();
    const body = {
      pujaTypeId: k.puja.id,
      pricePaise: 110_000,
      viewingModes: ['live', 'recording'] as ('live' | 'recording')[],
      capacity: 40,
      description: 'Abhishek',
      isActive: true,
    };
    const created = await k.admin.createPuja(ADMIN_USER, temple.id, body, META);
    expect(created).toMatchObject({
      pujaTypeId: k.puja.id,
      name: 'Satyanarayan Katha',
      nameHi: 'सत्यनारायण कथा',
      pricePaise: 110_000,
      viewingModes: ['live', 'recording'],
      capacity: 40,
      isActive: true,
    });
    expect(await code(k.admin.createPuja(ADMIN_USER, temple.id, body, META))).toBe(
      'TEMPLE_PUJA_EXISTS',
    );
    expect(
      await code(
        k.admin.createPuja(
          ADMIN_USER,
          temple.id,
          { ...body, pujaTypeId: '00000000-0000-4000-8000-000000000001' },
          META,
        ),
      ),
    ).toBe('BAD_REFERENCE');
    expect(
      await code(
        k.admin.createPuja(ADMIN_USER, '00000000-0000-4000-8000-000000000002', body, META),
      ),
    ).toBe('TEMPLE_NOT_FOUND');
    expect(k.pujasRepo.audits.map((a) => a.action)).toEqual(['temple_puja.create']);
  });

  it('a puja is only reachable through its own temple (a mismatch is a 404)', async () => {
    const k = createTemplePujaKit();
    const a = await k.pujaWithSlot();
    const other = k.temples.seedBookable();
    expect(
      await code(k.admin.updatePuja(ADMIN_USER, other.id, a.puja.id, { capacity: 3 }, META)),
    ).toBe('TEMPLE_PUJA_NOT_FOUND');
    expect(await code(k.admin.deletePuja(ADMIN_USER, other.id, a.puja.id, META))).toBe(
      'TEMPLE_PUJA_NOT_FOUND',
    );
    const done = await k.admin.updatePuja(
      ADMIN_USER,
      a.temple.id,
      a.puja.id,
      { pricePaise: 120_000, isActive: false },
      META,
    );
    expect(done).toMatchObject({ pricePaise: 120_000, isActive: false });
    // it has a slot: deleting is refused
    expect(await code(k.admin.deletePuja(ADMIN_USER, a.temple.id, a.puja.id, META))).toBe(
      'TEMPLE_PUJA_IN_USE',
    );
  });

  it('stores only the NORMALISED stream and recording links, and refuses anything else (STREAM_URL_REJECTED)', async () => {
    const k = createTemplePujaKit();
    const { puja, slot } = await k.pujaWithSlot({
      streamUrl: `${YT}?si=track&autoplay=1`,
      recordingUrl: null,
    });
    expect(slot.streamUrl).toBe(EMBED);
    const patched = await k.admin.updateSlot(
      ADMIN_USER,
      puja.id,
      slot.id,
      { recordingUrl: `https://youtu.be/aBcDeFgHiJk?t=5` },
      META,
    );
    expect(patched.recordingUrl).toBe(REC);
    for (const bad of [
      'javascript:alert(1)',
      'https://evil.example/embed/dQw4w9WgXcQ',
      `https://www.youtube.com@evil.example/embed/dQw4w9WgXcQ`,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ]) {
      expect(
        await code(k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { streamUrl: bad }, META)),
      ).toBe('STREAM_URL_REJECTED');
    }
    expect(
      await code(
        k.admin.updateSlot(
          ADMIN_USER,
          puja.id,
          slot.id,
          { recordingUrl: 'https://vimeo.com/1' },
          META,
        ),
      ),
    ).toBe('STREAM_URL_REJECTED');
    // the refused attempts changed nothing; null clears
    expect((await k.admin.listSlots(puja.id)).items[0]).toMatchObject({
      streamUrl: EMBED,
      recordingUrl: REC,
    });
    const cleared = await k.admin.updateSlot(
      ADMIN_USER,
      puja.id,
      slot.id,
      { streamUrl: null },
      META,
    );
    expect(cleared.streamUrl).toBeNull();
  });

  it('accepts a LiveKit link only for the configured host', async () => {
    const k = createTemplePujaKit({ env: { LIVEKIT_URL: 'wss://live.tredeva.test' } });
    const { puja, slot } = await k.pujaWithSlot();
    const ok = await k.admin.updateSlot(
      ADMIN_USER,
      puja.id,
      slot.id,
      { streamUrl: 'https://live.tredeva.test/room/slot-1?token=x' },
      META,
    );
    expect(ok.streamUrl).toBe('https://live.tredeva.test/room/slot-1');
    expect(
      await code(
        k.admin.updateSlot(
          ADMIN_USER,
          puja.id,
          slot.id,
          { streamUrl: 'https://other.example/room/slot-1' },
          META,
        ),
      ),
    ).toBe('STREAM_URL_REJECTED');
    const noLk = createTemplePujaKit();
    const s2 = await noLk.pujaWithSlot();
    expect(
      await code(
        noLk.admin.updateSlot(
          ADMIN_USER,
          s2.puja.id,
          s2.slot.id,
          { streamUrl: 'https://live.tredeva.test/room/slot-1' },
          META,
        ),
      ),
    ).toBe('STREAM_URL_REJECTED');
  });

  it('slot rules: a new slot must be in the future; capacity cannot drop below the seats taken; delete rules', async () => {
    const k = createTemplePujaKit();
    const { puja, slot } = await k.pujaWithSlot({ capacity: 3 });
    const past = new Date(k.time.now.getTime() - HOUR);
    expect(
      await code(
        k.admin.createSlot(
          ADMIN_USER,
          puja.id,
          {
            startsAt: past,
            endsAt: new Date(past.getTime() + HOUR),
            capacity: 2,
            streamUrl: null,
            recordingUrl: null,
            status: 'open',
          },
          META,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    const [a, b] = [k.user(), k.user()];
    await k.bookings.book(a, slot.id, { viewingMode: 'live' });
    await k.bookings.book(b, slot.id, { viewingMode: 'live' });
    expect(
      await code(k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { capacity: 1 }, META)),
    ).toBe('SLOT_CAPACITY_BELOW_BOOKED');
    expect(
      (await k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { capacity: 2 }, META)).capacity,
    ).toBe(2);
    expect(
      await code(
        k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { endsAt: new Date(slot.startsAt) }, META),
      ),
    ).toBe('VALIDATION_ERROR');
    // held seats block the delete
    expect(await code(k.admin.deleteSlot(ADMIN_USER, puja.id, slot.id, META))).toBe(
      'SLOT_HAS_BOOKINGS',
    );
    // an unused slot is deleted for real
    const fresh = await k.admin.createSlot(
      ADMIN_USER,
      puja.id,
      {
        startsAt: new Date(k.time.now.getTime() + 3 * DAY),
        endsAt: new Date(k.time.now.getTime() + 3 * DAY + HOUR),
        capacity: 5,
        streamUrl: null,
        recordingUrl: null,
        status: 'open',
      },
      META,
    );
    await k.admin.deleteSlot(ADMIN_USER, puja.id, fresh.id, META);
    expect((await k.admin.listSlots(puja.id)).items.map((s) => s.id)).toEqual([slot.id]);
    // after the holds expired the slot has only dead bookings: it is cancelled, not deleted
    await k.advance((SEAT_HOLD_MINUTES + 5) * MINUTE);
    expect(await k.admin.deleteSlot(ADMIN_USER, puja.id, slot.id, META)).toBeUndefined();
    expect((await k.admin.listSlots(puja.id)).items[0]).toMatchObject({
      status: 'cancelled',
      booked: 0,
    });
    expect(
      await code(k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { status: 'open' }, META)),
    ).toBe('TEMPLE_SLOT_NOT_FOUND');
  });
});

describe('public listing: never a stream or recording link', () => {
  it('pujas and slots carry no URL, no commission, no bank or account data; statuses are open | full | closed', async () => {
    const k = createTemplePujaKit();
    const { temple, puja, slot } = await k.pujaWithSlot({
      capacity: 1,
      streamUrl: YT,
      recordingUrl: 'https://youtu.be/aBcDeFgHiJk',
      temple: { commissionBps: 1500 },
    });
    const pujas = await k.publicSvc.pujas(temple.slug);
    expect(pujas.items).toEqual([
      {
        id: puja.id,
        name: 'Satyanarayan Katha',
        nameHi: 'सत्यनारायण कथा',
        description: 'Rudrabhishek with sankalp',
        descriptionHi: null,
        pricePaise: 110_000,
        viewingModes: ['live', 'in_person', 'recording'],
        capacity: 1,
      },
    ]);
    const open = await k.publicSvc.slots(puja.id, {});
    expect(open.items).toEqual([
      {
        id: slot.id,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        capacity: 1,
        seatsLeft: 1,
        status: 'open',
      },
    ]);
    await k.bookings.book(k.user(), slot.id, { viewingMode: 'live' });
    const full = await k.publicSvc.slots(puja.id, {});
    expect(full.items[0]).toMatchObject({ seatsLeft: 0, status: 'full' });
    await k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { status: 'closed' }, META);
    expect((await k.publicSvc.slots(puja.id, {})).items[0]).toMatchObject({ status: 'closed' });
    const everything = JSON.stringify([pujas, open, full, await k.publicSvc.slots(puja.id, {})]);
    expect(everything).not.toMatch(
      /youtube|youtu\.be|streamUrl|recordingUrl|stream_url|commission|acc_|bank|https?:/i,
    );
  });

  it('a started slot reads closed; the window and the limit are validated; cancelled slots are hidden', async () => {
    const k = createTemplePujaKit();
    const { puja, slot } = await k.pujaWithSlot({ startsInMs: HOUR });
    await k.advance(2 * HOUR);
    const from = new Date(k.time.now.getTime() - 3 * HOUR).toISOString();
    expect((await k.publicSvc.slots(puja.id, { from })).items[0]).toMatchObject({
      status: 'closed',
    });
    expect(await code(k.publicSvc.slots(puja.id, { from: '2026-12-10', to: '2026-12-09' }))).toBe(
      'VALIDATION_ERROR',
    );
    expect(await code(k.publicSvc.slots(puja.id, { from: '2026-12-01', to: '2027-12-01' }))).toBe(
      'VALIDATION_ERROR',
    );
    await k.pujasRepo.deleteSlot(slot.id, ADMIN_USER.id, () => ({
      action: 'x',
      targetType: 'x',
      targetId: 'x',
      requestId: null,
      ip: null,
      before: null,
      after: null,
    }));
    expect((await k.publicSvc.slots(puja.id, { from })).items).toHaveLength(0);
  });

  it('an IST day bound covers the whole IST day', async () => {
    const k = createTemplePujaKit();
    // 2026-12-03 04:30Z is 10:00 IST on the 3rd
    const { puja } = await k.pujaWithSlot({
      startsInMs: new Date('2026-12-03T04:30:00Z').getTime() - k.time.now.getTime(),
    });
    expect(
      (await k.publicSvc.slots(puja.id, { from: '2026-12-03', to: '2026-12-03' })).items,
    ).toHaveLength(1);
    expect(
      (await k.publicSvc.slots(puja.id, { from: '2026-12-04', to: '2026-12-04' })).items,
    ).toHaveLength(0);
    expect(
      (await k.publicSvc.slots(puja.id, { from: '2026-12-02', to: '2026-12-02' })).items,
    ).toHaveLength(0);
  });

  it('nothing of a temple that cannot take money is public (inactive puja, suspended temple, unknown ids)', async () => {
    const k = createTemplePujaKit();
    const { temple, puja } = await k.pujaWithSlot();
    await k.admin.updatePuja(ADMIN_USER, temple.id, puja.id, { isActive: false }, META);
    expect((await k.publicSvc.pujas(temple.slug)).items).toEqual([]);
    expect(await code(k.publicSvc.slots(puja.id, {}))).toBe('TEMPLE_PUJA_NOT_FOUND');
    await k.admin.updatePuja(ADMIN_USER, temple.id, puja.id, { isActive: true }, META);
    k.temples.temples.get(temple.id)!.status = 'suspended';
    expect(await code(k.publicSvc.pujas(temple.slug))).toBe('TEMPLE_NOT_FOUND');
    expect(await code(k.publicSvc.slots(puja.id, {}))).toBe('TEMPLE_PUJA_NOT_FOUND');
    expect(await code(k.publicSvc.slots('00000000-0000-4000-8000-000000000009', {}))).toBe(
      'TEMPLE_PUJA_NOT_FOUND',
    );
  });
});

describe('booking: the seat hold', () => {
  it('holds a seat for 15 minutes, snapshots price and names, and shows the booking in the frontend shape', async () => {
    const k = createTemplePujaKit();
    const { temple, puja, slot } = await k.pujaWithSlot({ temple: { commissionBps: 1000 } });
    const u = k.withEmail(k.user());
    const held = await k.bookings.book(u, slot.id, {
      viewingMode: 'live',
      sankalpNames: ['Asha', 'Ravi  Verma', ' '],
    });
    expect(held).toEqual({
      id: held.id,
      reference: expect.stringMatching(/^TB-[A-Z0-9]{6}$/),
      status: 'held',
      viewingMode: 'live',
      temple: {
        id: temple.id,
        slug: temple.slug,
        name: temple.name,
        nameHi: temple.nameHi,
        city: 'Varanasi',
      },
      puja: { id: puja.id, name: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
      slot: { id: slot.id, startsAt: slot.startsAt, endsAt: slot.endsAt },
      pricePaise: 110_000,
      sankalpNames: 'Asha, Ravi Verma',
      holdExpiresAt: new Date(k.time.now.getTime() + SEAT_HOLD_MINUTES * MINUTE).toISOString(),
      streamUrl: null,
      recordingUrl: null,
      createdAt: k.time.now.toISOString(),
    });
    const row = [...k.pujasRepo.bookings.values()][0]!;
    expect(row).toMatchObject({
      commissionBps: 1000,
      commissionPaise: 11_000,
      transferPaise: 99_000,
      pricePaise: 110_000,
    });
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    // the hold-expiry job is scheduled on the outbox
    const job = k.repo.outbox.find((o) => o.topic === 'temple-booking.expire-hold')!;
    expect(job.payload).toEqual({ bookingId: held.id });
    expect(job.availableAt.getTime()).toBeGreaterThanOrEqual(
      k.time.now.getTime() + SEAT_HOLD_MINUTES * MINUTE,
    );
  });

  it('a retry returns the SAME hold (no second seat); a different person takes another seat', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot();
    const u = k.user();
    const a = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    const b = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    expect(b.id).toBe(a.id);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    await k.bookings.book(k.user(), slot.id, { viewingMode: 'in_person' });
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(2);
  });

  it('NEVER oversells: 40 people racing for 5 seats get exactly 5, the rest SLOT_FULL', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 5 });
    const people = Array.from({ length: 40 }, () => k.user());
    const results = await Promise.allSettled(
      people.map((u) => k.bookings.book(u, slot.id, { viewingMode: 'in_person' })),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(5);
    expect(failed).toHaveLength(35);
    for (const f of failed)
      expect((f.reason as { getResponse(): { code: string } }).getResponse().code).toBe(
        'SLOT_FULL',
      );
    const s = k.pujasRepo.slots.get(slot.id)!;
    expect(s.booked).toBe(5);
    expect(s.booked).toBeLessThanOrEqual(s.capacity);
    expect(k.pujasRepo.statusCounts(slot.id).held).toBe(5);
  });

  it('the same person racing against themselves still holds ONE seat', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 10 });
    const u = k.user();
    const all = await Promise.all(
      Array.from({ length: 6 }, () => k.bookings.book(u, slot.id, { viewingMode: 'live' })),
    );
    expect(new Set(all.map((b) => b.id)).size).toBe(1);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
  });

  it('an expired hold gives the seat back (the delayed job), and the next person can take it', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 1 });
    const a = k.user();
    const held = await k.bookings.book(a, slot.id, { viewingMode: 'live' });
    expect(await code(k.bookings.book(k.user(), slot.id, { viewingMode: 'live' }))).toBe(
      'SLOT_FULL',
    );
    // just before the deadline nothing is released
    await k.advance((SEAT_HOLD_MINUTES - 1) * MINUTE);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    await k.advance(2 * MINUTE);
    expect(k.pujasRepo.bookings.get(held.id)!.status).toBe('expired');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
    const b = await k.bookings.book(k.user(), slot.id, { viewingMode: 'live' });
    expect(b.status).toBe('held');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    // a replay of the expiry job changes nothing (idempotent)
    await k.jobs.expireHold(held.id);
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(1);
    // and the first person sees the truth
    expect((await k.bookings.get(a, held.id)).status).toBe('expired');
  });

  it('releasing never goes below zero and never double-releases', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 3 });
    const held = await k.bookings.book(k.user(), slot.id, { viewingMode: 'live' });
    await k.advance(20 * MINUTE);
    await k.jobs.expireHold(held.id);
    await k.jobs.expireHold(held.id);
    expect(await k.pujasRepo.expireHold(held.id, k.clock())).toBeNull();
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
  });

  it('a sweep releases a hold whose job was lost; paying an expired hold is HOLD_EXPIRED', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ capacity: 2 });
    const u = k.user();
    const held = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    k.time.now = new Date(k.time.now.getTime() + 30 * MINUTE); // no pump: the job did not run
    expect(await code(k.bookings.pay(u, held.id))).toBe('HOLD_EXPIRED');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0); // paying released it lazily
    const h2 = await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    k.time.now = new Date(k.time.now.getTime() + 30 * MINUTE);
    const r = await k.jobs.reconcile();
    expect(r.holdsReleased).toBe(1);
    expect(k.pujasRepo.bookings.get(h2.id)!.status).toBe('expired');
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
  });

  it('a person cannot hold more than a handful of unpaid seats', async () => {
    const k = createTemplePujaKit();
    const u = k.user();
    for (let i = 0; i < 5; i++) {
      const { slot } = await k.pujaWithSlot();
      await k.bookings.book(u, slot.id, { viewingMode: 'live' });
    }
    const { slot } = await k.pujaWithSlot();
    expect(await code(k.bookings.book(u, slot.id, { viewingMode: 'live' }))).toBe('TOO_MANY_HOLDS');
  });

  it('refuses: a mode the puja does not offer, a closed or started slot, a temple that cannot take money, unknown slots', async () => {
    const k = createTemplePujaKit();
    const { temple, puja, slot } = await k.pujaWithSlot({ modes: ['live'] });
    const u = k.user();
    expect(await code(k.bookings.book(u, slot.id, { viewingMode: 'in_person' }))).toBe(
      'VIEWING_MODE_NOT_OFFERED',
    );
    await k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { status: 'closed' }, META);
    expect(await code(k.bookings.book(u, slot.id, { viewingMode: 'live' }))).toBe('SLOT_CLOSED');
    await k.admin.updateSlot(ADMIN_USER, puja.id, slot.id, { status: 'open' }, META);
    k.temples.temples.get(temple.id)!.status = 'suspended';
    expect(await code(k.bookings.book(u, slot.id, { viewingMode: 'live' }))).toBe(
      'TEMPLE_NOT_BOOKABLE',
    );
    k.temples.temples.get(temple.id)!.status = 'active';
    k.temples.linked.get(temple.id)!.status = 'suspended';
    expect(await code(k.bookings.book(u, slot.id, { viewingMode: 'live' }))).toBe(
      'TEMPLE_NOT_BOOKABLE',
    );
    k.temples.linked.get(temple.id)!.status = 'activated';
    expect(
      await code(
        k.bookings.book(u, '00000000-0000-4000-8000-000000000003', { viewingMode: 'live' }),
      ),
    ).toBe('TEMPLE_SLOT_NOT_FOUND');
    // a slot that already started
    const late = await k.pujaWithSlot({ startsInMs: HOUR });
    await k.advance(2 * HOUR);
    expect(await code(k.bookings.book(u, late.slot.id, { viewingMode: 'live' }))).toBe(
      'SLOT_CLOSED',
    );
    expect(k.pujasRepo.slots.get(late.slot.id)!.booked).toBe(0);
  });

  it('a commission that would leave the temple nothing is refused, not charged', async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot({ temple: { commissionBps: 10_000 } });
    expect(await code(k.bookings.book(k.user(), slot.id, { viewingMode: 'live' }))).toBe(
      'TEMPLE_NOT_BOOKABLE',
    );
    expect(k.pujasRepo.slots.get(slot.id)!.booked).toBe(0);
  });

  it("someone else's booking is a 404", async () => {
    const k = createTemplePujaKit();
    const { slot } = await k.pujaWithSlot();
    const [a, b] = [k.user(), k.user()];
    const held = await k.bookings.book(a, slot.id, { viewingMode: 'live' });
    expect(await code(k.bookings.get(b, held.id))).toBe('TEMPLE_BOOKING_NOT_FOUND');
    expect(await code(k.bookings.pay(b, held.id))).toBe('TEMPLE_BOOKING_NOT_FOUND');
    expect(await code(k.bookings.get(a, '00000000-0000-4000-8000-000000000004'))).toBe(
      'TEMPLE_BOOKING_NOT_FOUND',
    );
    expect((await k.bookings.list(b, {} as never)).items).toEqual([]);
    expect((await k.bookings.list(a, {} as never)).items.map((x) => x.id)).toEqual([held.id]);
  });
});

describe('stream window (decision 10)', () => {
  const base: Parameters<typeof visibleLinks>[0] = {
    status: 'confirmed',
    viewingMode: 'live',
    slotStartsAt: new Date('2026-12-03T10:00:00Z'),
    slotEndsAt: new Date('2026-12-03T12:00:00Z'),
    slotStreamUrl: EMBED,
    slotRecordingUrl: REC,
  };
  const at = (iso: string, over: Partial<typeof base> = {}) =>
    visibleLinks({ ...base, ...over }, new Date(iso));

  it('live: from 30 minutes before the start until 3 hours after the end, inclusive, null outside', () => {
    expect(STREAM_OPENS_BEFORE_MS).toBe(30 * MINUTE);
    expect(STREAM_CLOSES_AFTER_MS).toBe(3 * HOUR);
    expect(at('2026-12-03T09:29:59Z').streamUrl).toBeNull();
    expect(at('2026-12-03T09:30:00Z').streamUrl).toBe(EMBED);
    expect(at('2026-12-03T11:00:00Z').streamUrl).toBe(EMBED);
    expect(at('2026-12-03T15:00:00Z').streamUrl).toBe(EMBED);
    expect(at('2026-12-03T15:00:01Z').streamUrl).toBeNull();
  });

  it('only a confirmed booking of the right mode sees a link', () => {
    for (const status of ['held', 'cancelled', 'refunded', 'expired'] as const) {
      expect(at('2026-12-03T11:00:00Z', { status })).toEqual({
        streamUrl: null,
        recordingUrl: null,
      });
    }
    expect(at('2026-12-03T11:00:00Z', { viewingMode: 'in_person' })).toEqual({
      streamUrl: null,
      recordingUrl: null,
    });
    expect(at('2026-12-03T11:00:00Z', { viewingMode: 'recording' }).streamUrl).toBeNull();
    expect(at('2026-12-03T11:00:00Z', { slotStreamUrl: null }).streamUrl).toBeNull();
  });

  it('recording mode: the recording link only after the slot has ended, and never to a live booker', () => {
    expect(at('2026-12-03T11:59:59Z', { viewingMode: 'recording' }).recordingUrl).toBeNull();
    expect(at('2026-12-03T12:00:00Z', { viewingMode: 'recording' }).recordingUrl).toBe(REC);
    expect(at('2027-03-01T00:00:00Z', { viewingMode: 'recording' }).recordingUrl).toBe(REC);
    expect(at('2026-12-03T13:00:00Z', { viewingMode: 'live' }).recordingUrl).toBeNull();
    expect(
      at('2026-12-03T13:00:00Z', { viewingMode: 'recording', slotRecordingUrl: null }).recordingUrl,
    ).toBeNull();
  });
});

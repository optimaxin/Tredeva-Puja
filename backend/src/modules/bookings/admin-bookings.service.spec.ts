import { SLOT_ISO, SLUG, ADMIN_USER, META, createBookingsKit } from './testing/kit.js';

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);

describe('AdminBookingsService', () => {
  it('lists bookings with filters and cursor pagination', async () => {
    const k = createBookingsKit();
    for (let i = 0; i < 3; i++) k.repo.seedPandit({ specializations: [SLUG] });
    const made = [] as string[];
    for (let i = 0; i < 3; i++) {
      k.time.now = new Date(k.time.now.getTime() + 1000);
      const u = k.user();
      const a = k.address(u.id);
      const d = await k.bookings.create(
        u,
        k.offlineBody(a.id, { scheduledFor: new Date(`2026-12-0${3 + i}T04:30:00.000Z`) }),
        {},
      );
      made.push(d.id);
    }
    const page1 = await k.admin.list({ limit: 2 });
    expect(page1.items.map((b) => b.id)).toEqual([made[2], made[1]]);
    expect(page1.items[0]).toMatchObject({ status: 'payment_pending', panditId: null });
    expect(page1.items[0]?.customerId).toBeTruthy();
    const page2 = await k.admin.list({ limit: 2, cursor: page1.nextCursor! });
    expect(page2.items.map((b) => b.id)).toEqual([made[0]]);
    expect((await k.admin.list({ limit: 10, status: 'confirmed' })).items).toEqual([]);
    const code0 = page2.items[0]!.code;
    expect(
      (await k.admin.list({ limit: 10, q: code0.slice(0, 5).toLowerCase() })).items.length,
    ).toBeGreaterThan(0);
    expect((await k.admin.list({ limit: 10, q: 'TP-NOPE' })).items).toEqual([]);
    // slot date range, inclusive of the end day (IST)
    expect(
      (await k.admin.list({ limit: 10, from: '2026-12-03', to: '2026-12-03' })).items,
    ).toHaveLength(1);
    expect(
      (await k.admin.list({ limit: 10, from: '2026-12-03', to: '2026-12-04' })).items,
    ).toHaveLength(2);
    expect((await k.admin.list({ limit: 10, from: '2026-12-10' })).items).toEqual([]);
  });

  it('shows the full detail with payments and the actor trail', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    const d = await k.admin.get(detail.id);
    expect(d).toMatchObject({ status: 'confirmed', customerId: u.id, panditId: null });
    expect(d.payments).toHaveLength(1);
    expect(d.payments[0]).toMatchObject({
      provider: 'fake',
      status: 'captured',
      amountPaise: 100_000,
    });
    expect(d.adminEvents.map((e) => [e.event, e.actorRole])).toEqual([
      ['create', 'customer'],
      ['request_payment', 'customer'],
      ['payment_captured', 'system'],
    ]);
    await rejectsWith(k.admin.get('00000000-0000-4000-8000-00000000dead'), 'BOOKING_NOT_FOUND');
  });

  it('keeps the street address out of the admin view (city, state and pincode stay)', async () => {
    const k = createBookingsKit();
    const { detail } = await k.booked();
    const d = await k.admin.get(detail.id);
    expect(d.address).toEqual({
      label: 'Home',
      line1: '[hidden]',
      line2: '[hidden]',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
    });
    expect(JSON.stringify(d)).not.toContain('MG Road');
  });

  describe('assign', () => {
    it('assigns an approved pandit to a confirmed booking, writing the event and the audit row atomically', async () => {
      const k = createBookingsKit();
      const { u, detail, pandit } = await k.booked();
      await k.pay(u, detail.id);
      const d = await k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META);
      expect(d).toMatchObject({
        status: 'pandit_assigned',
        panditId: pandit.id,
        pandit: { firstName: 'Ramesh' },
      });
      expect(k.repo.events.at(-1)).toMatchObject({
        event: 'assign_pandit',
        actorRole: 'admin',
        actorUserId: ADMIN_USER.id,
        meta: { panditId: pandit.id },
        requestId: 'req-1',
      });
      expect(k.repo.audits.at(-1)).toMatchObject({
        action: 'bookings.assign',
        targetType: 'booking',
        targetId: detail.id,
        actorId: ADMIN_USER.id,
        before: { status: 'confirmed', panditId: null },
        after: { status: 'pandit_assigned', panditId: pandit.id },
      });
    });

    it('answers 409 PANDIT_UNAVAILABLE when the DB exclusion constraint refuses an overlap, and changes nothing', async () => {
      const k = createBookingsKit();
      const p1 = k.repo.seedPandit({ specializations: [SLUG] });
      k.repo.seedPandit({ specializations: [SLUG] });
      const first = await k.booked();
      const second = await k.booked({
        scheduledFor: new Date(new Date(SLOT_ISO).getTime() + 30 * 60_000),
      });
      await k.pay(first.u, first.detail.id);
      await k.pay(second.u, second.detail.id);
      await k.admin.assign(ADMIN_USER, first.detail.id, { panditId: p1.id }, META);
      const events = k.repo.events.length;
      const audits = k.repo.audits.length;
      await rejectsWith(
        k.admin.assign(ADMIN_USER, second.detail.id, { panditId: p1.id }, META),
        'PANDIT_UNAVAILABLE',
      );
      expect(k.repo.events.length).toBe(events);
      expect(k.repo.audits.length).toBe(audits);
      expect(k.repo.bookings.get(second.detail.id)).toMatchObject({
        status: 'confirmed',
        panditId: null,
      });
    });

    it('refuses unknown or unapproved pandits and bookings that are not confirmed', async () => {
      const k = createBookingsKit();
      const { u, detail, pandit } = await k.booked();
      await rejectsWith(
        k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META),
        'INVALID_TRANSITION',
      );
      await k.pay(u, detail.id);
      await rejectsWith(
        k.admin.assign(
          ADMIN_USER,
          detail.id,
          { panditId: '00000000-0000-4000-8000-00000000beef' },
          META,
        ),
        'PANDIT_NOT_FOUND',
      );
      pandit.status = 'suspended';
      await rejectsWith(
        k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META),
        'PANDIT_UNAVAILABLE',
      );
      pandit.status = 'approved';
      await k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META);
      await rejectsWith(
        k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META),
        'INVALID_TRANSITION',
      );
      await rejectsWith(
        k.admin.assign(
          ADMIN_USER,
          '00000000-0000-4000-8000-00000000dead',
          { panditId: pandit.id },
          META,
        ),
        'BOOKING_NOT_FOUND',
      );
    });

    it('rolls the whole change back when the audit row cannot be written', async () => {
      const k = createBookingsKit();
      const { u, detail, pandit } = await k.booked();
      await k.pay(u, detail.id);
      k.repo.auditFault = new Error('audit down');
      await expect(
        k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META),
      ).rejects.toThrow('audit down');
      expect(k.repo.bookings.get(detail.id)).toMatchObject({ status: 'confirmed', panditId: null });
      expect(k.repo.events.at(-1)?.event).toBe('payment_captured');
    });
  });

  describe('cancel', () => {
    it('cancels as admin with an audit row and the refund preview', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      await k.pay(u, detail.id);
      const res = await k.admin.cancel(ADMIN_USER, detail.id, { reason: 'Pandit fell ill' }, META);
      expect(res.booking).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'admin',
        cancelReason: 'Pandit fell ill',
      });
      expect(res.refundPreview).toMatchObject({ rule: 'before_assignment', amountPaise: 100_000 });
      expect(k.repo.audits.at(-1)).toMatchObject({
        action: 'bookings.cancel',
        actorId: ADMIN_USER.id,
        before: { status: 'confirmed' },
        after: { status: 'cancelled', cancelledBy: 'admin' },
      });
      expect(k.repo.events.at(-1)).toMatchObject({ event: 'cancel', actorRole: 'admin' });
    });

    it('is NOT_CANCELLABLE for a finished booking and 404 for an unknown one', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
      await rejectsWith(
        k.admin.cancel(ADMIN_USER, detail.id, { reason: 'y' }, META),
        'NOT_CANCELLABLE',
      );
      await rejectsWith(
        k.admin.cancel(ADMIN_USER, '00000000-0000-4000-8000-00000000dead', { reason: 'y' }, META),
        'BOOKING_NOT_FOUND',
      );
    });
  });
});

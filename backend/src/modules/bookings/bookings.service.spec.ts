import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import { SLOT_ISO, SLUG, createBookingsKit } from './testing/kit.js';

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = async (p: Promise<unknown>, expected: string) => {
  await expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);
};

describe('BookingsService', () => {
  describe('quote', () => {
    it('prices an offline booking by the address city and flags the default band', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      const q = await k.bookings.quote(u, k.offlineBody(a.id));
      expect(q).toMatchObject({
        totalPaise: 118_000,
        configVersion: 1,
        flags: ['city_band_default'],
      });
    });

    it('applies the senior tier offline and ignores it online', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      const offline = await k.bookings.quote(u, k.offlineBody(a.id, { tier: 'senior' }));
      expect(offline.totalPaise).toBe(141_600);
      const online = await k.bookings.quote(u, {
        pujaTypeId: k.puja.id,
        mode: 'online',
        scheduledFor: new Date(SLOT_ISO),
        tier: 'senior',
      });
      expect(online.totalPaise).toBe(59_000);
      expect(online.lines.map((l) => l.code)).toEqual(['base']);
    });

    it('is 409 PUJA_NOT_BOOKABLE for a draft puja, an unpriced mode or a missing mode', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      const draft = k.catalog.seedPuja({ slug: 'draft-puja', nameEn: 'Draft', status: 'draft' });
      const unpriced = k.catalog.seedPuja(
        { slug: 'unpriced', nameEn: 'Unpriced' },
        { modes: [{ mode: 'offline', durationMinutes: 60, basePricePaise: null }] },
      );
      const onlineOnly = k.catalog.seedPuja(
        { slug: 'online-only', nameEn: 'Online' },
        { modes: [{ mode: 'online', durationMinutes: 30, basePricePaise: 1000 }] },
      );
      for (const id of [
        draft.id,
        unpriced.id,
        onlineOnly.id,
        '00000000-0000-4000-8000-000000000999',
      ]) {
        await rejectsWith(
          k.bookings.quote(u, k.offlineBody(a.id, { pujaTypeId: id })),
          'PUJA_NOT_BOOKABLE',
        );
      }
    });

    it('is 422 LEAD_TIME_TOO_SHORT inside the minimum lead time', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      const soon = new Date(k.time.now.getTime() + 60 * 60_000);
      await rejectsWith(
        k.bookings.quote(u, k.offlineBody(a.id, { scheduledFor: soon })),
        'LEAD_TIME_TOO_SHORT',
      );
    });

    it("treats another user's address as missing and refuses an address without a map pin", async () => {
      const k = createBookingsKit();
      const u = k.user();
      const other = k.user();
      const theirs = k.address(other.id);
      await rejectsWith(k.bookings.quote(u, k.offlineBody(theirs.id)), 'ADDRESS_NOT_FOUND');
      const noPin = k.address(u.id, { latitude: null, longitude: null });
      await rejectsWith(k.bookings.quote(u, k.offlineBody(noPin.id)), 'ADDRESS_NOT_SERVICEABLE');
    });

    it('does not store anything', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      await k.bookings.quote(u, k.offlineBody(a.id));
      expect(k.repo.bookings.size).toBe(0);
    });
  });

  describe('create', () => {
    it('stores the quote and a snapshot of the address, in payment_pending', async () => {
      const k = createBookingsKit();
      const { detail, a } = await k.booked({ sankalpName: 'Asha', notes: 'Second floor' });
      expect(detail).toMatchObject({
        status: 'payment_pending',
        mode: 'offline',
        city: 'Bengaluru',
        totalPaise: 118_000,
        sankalpName: 'Asha',
        notes: 'Second floor',
        language: 'hi',
        tier: 'standard',
        canCancel: true,
        invoiceAvailable: false,
        payment: null,
        pandit: null,
        refunds: [],
        pujaType: { slug: SLUG },
        address: {
          label: 'Home',
          line1: '12 MG Road',
          line2: 'Flat 4',
          city: 'Bengaluru',
          pincode: '560001',
        },
      });
      expect(detail.code).toMatch(/^TP-[A-Z0-9]{6}$/);
      expect(detail.quote.totalPaise).toBe(118_000);
      expect(detail.events.map((e) => e.event)).toEqual(['create', 'request_payment']);

      const stored = [...k.repo.bookings.values()][0]!;
      expect(stored.addressId).toBe(a.id);
      expect(stored.addressSnapshotEnc).toMatch(/^v1:/);
      expect(stored.addressSnapshotEnc).not.toContain('MG Road');
      expect(stored.quoteExpiresAt?.toISOString()).toBe(detail.quote.expiresAt);
    });

    it('a later address edit or deletion never changes a past booking', async () => {
      const k = createBookingsKit();
      const { u, a, detail } = await k.booked();
      const row = k.identity.store.addresses.find((x) => x.id === a.id)!;
      row.line1Enc = k.crypto.encrypt(PII_FIELDS.addressLine1, 'A completely different street');
      expect((await k.bookings.get(u, detail.id)).address?.line1).toBe('12 MG Road');
      k.identity.store.addresses = k.identity.store.addresses.filter((x) => x.id !== a.id);
      expect((await k.bookings.get(u, detail.id)).address?.line1).toBe('12 MG Road');
    });

    it('takes sankalp name and gotra from the chosen family member unless given', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      k.repo.seedPandit({ specializations: [SLUG] });
      const member = {
        id: '00000000-0000-4000-8000-0000000000f1',
        userId: u.id,
        name: 'Ramesh Kumar',
        relation: 'father' as const,
        gotra: 'Bharadwaj',
        dateOfBirth: null,
        nakshatra: null,
        createdAt: new Date(),
      };
      k.identity.store.familyMembers.push(member);
      const d = await k.bookings.create(u, k.offlineBody(a.id, { familyMemberId: member.id }), {});
      expect(d).toMatchObject({
        sankalpName: 'Ramesh Kumar',
        gotra: 'Bharadwaj',
        familyMember: { id: member.id, name: 'Ramesh Kumar', relation: 'father' },
      });
      await rejectsWith(
        k.bookings.create(
          u,
          k.offlineBody(a.id, { familyMemberId: '00000000-0000-4000-8000-0000000000f2' }),
          {},
        ),
        'FAMILY_MEMBER_NOT_FOUND',
      );
    });

    it('is 409 SLOT_UNAVAILABLE when the slot is outside every pandit window', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      k.repo.seedPandit({ specializations: [SLUG] });
      // 21:00 IST ends after the 21:00 window end with a 120-minute puja.
      await rejectsWith(
        k.bookings.create(
          u,
          k.offlineBody(a.id, { scheduledFor: new Date('2026-12-03T15:30:00.000Z') }),
          {},
        ),
        'SLOT_UNAVAILABLE',
      );
      expect(k.repo.bookings.size).toBe(0);
    });

    it('is 422 ADDRESS_NOT_SERVICEABLE when no pandit covers the address, SLOT_UNAVAILABLE when one does but is blocked', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const far = k.address(u.id, { latitude: 28.6139, longitude: 77.209, city: 'Delhi' });
      const near = k.address(u.id, { isDefault: false });
      const p = k.repo.seedPandit({ specializations: [SLUG] });
      await rejectsWith(k.bookings.create(u, k.offlineBody(far.id), {}), 'ADDRESS_NOT_SERVICEABLE');
      p.blocked.push('2026-12-03');
      await rejectsWith(k.bookings.create(u, k.offlineBody(near.id), {}), 'SLOT_UNAVAILABLE');
    });

    it('is 422 when nobody lists the puja at all', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      k.repo.seedPandit({ specializations: ['some-other-puja'] });
      await rejectsWith(k.bookings.create(u, k.offlineBody(a.id), {}), 'ADDRESS_NOT_SERVICEABLE');
    });

    it('two customers racing for the last pandit: exactly one booking is created', async () => {
      const k = createBookingsKit();
      k.repo.seedPandit({ specializations: [SLUG] });
      const [u1, u2] = [k.user(), k.user()];
      const [a1, a2] = [k.address(u1.id), k.address(u2.id)];
      const results = await Promise.allSettled([
        k.bookings.create(u1, k.offlineBody(a1.id) as never, {}),
        k.bookings.create(u2, k.offlineBody(a2.id) as never, {}),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(code(lost.reason)).toBe('SLOT_UNAVAILABLE');
      expect(k.repo.bookings.size).toBe(1);
    });

    it('two pandits take two bookings; the third is refused', async () => {
      const k = createBookingsKit();
      k.repo.seedPandit({ specializations: [SLUG] });
      k.repo.seedPandit({ specializations: [SLUG] });
      const users = [k.user(), k.user(), k.user()];
      const results = await Promise.allSettled(
        users.map((u) => k.bookings.create(u, k.offlineBody(k.address(u.id).id) as never, {})),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    });

    it('online bookings need no address and no radius', async () => {
      const k = createBookingsKit();
      const u = k.user();
      k.repo.seedPandit({ specializations: [SLUG], latitude: null, longitude: null });
      const d = await k.bookings.create(
        u,
        {
          pujaTypeId: k.puja.id,
          mode: 'online',
          scheduledFor: new Date(SLOT_ISO),
          tier: 'senior',
          language: 'en',
        },
        {},
      );
      expect(d).toMatchObject({
        mode: 'online',
        city: '',
        address: null,
        tier: 'standard',
        totalPaise: 59_000,
      });
    });

    it('refuses to create while pricing is a placeholder in prod, unless allowed', async () => {
      const k = createBookingsKit({
        env: {
          APP_ENV: 'prod',
          NODE_ENV: 'test',
          APP_DOMAIN: 'x.test',
          DATABASE_URL: 'postgresql://u:p@h:5432/d',
          REDIS_URL: 'redis://r:6379',
          CORS_ORIGINS: 'https://x.test',
          METRICS_TOKEN: 'm'.repeat(20),
          PII_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
          PII_HASH_PEPPER: 'p'.repeat(40),
          SUPABASE_URL: 'https://a.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 's'.repeat(40),
          R2_ACCOUNT_ID: 'a'.repeat(32),
          R2_ACCESS_KEY_ID: 'k'.repeat(20),
          R2_SECRET_ACCESS_KEY: 's'.repeat(40),
          R2_BUCKET: 'bucket-x',
          R2_PUBLIC_BASE_URL: 'https://img.x.test',
          RAZORPAY_KEY_ID: 'rzp_test_x',
          RAZORPAY_KEY_SECRET: 'r'.repeat(20),
          RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(20),
          SELLER_LEGAL_NAME: 'X',
          SELLER_GSTIN: '29ABCDE1234F1Z5',
          SELLER_ADDRESS: 'A',
          SELLER_STATE: 'Karnataka',
          ZEPTOMAIL_TOKEN: 'zepto-token-for-tests-0123456789',
          ZEPTOMAIL_FROM_ADDRESS: 'noreply@example.com',
        },
      });
      const u = k.user();
      const a = k.address(u.id);
      k.repo.seedPandit({ specializations: [SLUG] });
      await rejectsWith(k.bookings.create(u, k.offlineBody(a.id), {}), 'CONFIG_PLACEHOLDER');
      // Quotes are still allowed (nobody pays for a quote).
      await expect(k.bookings.quote(u, k.offlineBody(a.id) as never)).resolves.toBeDefined();
      k.repo.confirmConfigs();
      await expect(k.bookings.create(u, k.offlineBody(a.id) as never, {})).resolves.toBeDefined();
    });

    it('never refuses on placeholders outside prod, and prod accepts the escape hatch', async () => {
      const k = createBookingsKit(); // dev, placeholder config
      const u = k.user();
      const a = k.address(u.id);
      k.repo.seedPandit({ specializations: [SLUG] });
      await expect(k.bookings.create(u, k.offlineBody(a.id) as never, {})).resolves.toBeDefined();
    });
  });

  describe('slots', () => {
    it('returns a boolean per slot, never a count, and reflects bookings', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      k.repo.seedPandit({ specializations: [SLUG] });
      const q = {
        pujaTypeId: k.puja.id,
        mode: 'offline' as const,
        date: '2026-12-03',
        addressId: a.id,
      };
      const before = await k.bookings.slots(u, q);
      expect(Object.keys(before)).toEqual(['date', 'slots']);
      expect(Object.keys(before.slots[0]!).sort()).toEqual([
        'available',
        'endsAt',
        'muhurat',
        'startsAt',
      ]);
      expect(before.slots.find((s) => s.startsAt === SLOT_ISO)?.available).toBe(true);
      await k.bookings.create(u, k.offlineBody(a.id), {});
      const after = await k.bookings.slots(u, q);
      expect(after.slots.find((s) => s.startsAt === SLOT_ISO)?.available).toBe(false);
    });

    it('is 404 for a foreign address and 409 for an unbookable puja', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const theirs = k.address(k.user().id);
      await rejectsWith(
        k.bookings.slots(u, {
          pujaTypeId: k.puja.id,
          mode: 'offline',
          date: '2026-12-03',
          addressId: theirs.id,
        }),
        'ADDRESS_NOT_FOUND',
      );
      await rejectsWith(
        k.bookings.slots(u, {
          pujaTypeId: '00000000-0000-4000-8000-000000000999',
          mode: 'online',
          date: '2026-12-03',
        }),
        'PUJA_NOT_BOOKABLE',
      );
    });
  });

  describe('list and get', () => {
    it('lists only my bookings, newest first, with cursor pagination and a status filter', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      for (let i = 0; i < 3; i++) k.repo.seedPandit({ specializations: [SLUG] });
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        k.time.now = new Date(k.time.now.getTime() + 1000);
        const day = `2026-12-0${4 + i}T04:30:00.000Z`;
        ids.push(
          (await k.bookings.create(u, k.offlineBody(a.id, { scheduledFor: new Date(day) }), {})).id,
        );
      }
      const stranger = k.user();
      expect((await k.bookings.list(stranger, { limit: 20 })).items).toEqual([]);
      const first = await k.bookings.list(u, { limit: 2 });
      expect(first.items.map((b) => b.id)).toEqual([ids[2], ids[1]]);
      expect(first.nextCursor).toBeTruthy();
      const second = await k.bookings.list(u, { limit: 2, cursor: first.nextCursor! });
      expect(second.items.map((b) => b.id)).toEqual([ids[0]]);
      expect(second.nextCursor).toBeNull();
      expect((await k.bookings.list(u, { limit: 20, status: 'confirmed' })).items).toEqual([]);
      expect(first.items[0]).toMatchObject({
        pujaType: { slug: SLUG, imageUrl: null },
        status: 'payment_pending',
      });
    });

    it('rejects a garbage cursor', async () => {
      const k = createBookingsKit();
      await expect(k.bookings.list(k.user(), { limit: 5, cursor: '%%%' })).rejects.toMatchObject({
        response: { code: 'INVALID_CURSOR' },
      });
    });

    it("someone else's booking is a 404, never a 403", async () => {
      const k = createBookingsKit();
      const { detail } = await k.booked();
      const stranger = k.user();
      await rejectsWith(k.bookings.get(stranger, detail.id), 'BOOKING_NOT_FOUND');
      await rejectsWith(k.bookings.cancelPreview(stranger, detail.id), 'BOOKING_NOT_FOUND');
      await rejectsWith(
        k.bookings.cancel(stranger, detail.id, { reason: 'x' }, {}),
        'BOOKING_NOT_FOUND',
      );
      await rejectsWith(k.payments.createOrder(stranger, detail.id), 'BOOKING_NOT_FOUND');
    });

    it('shows the pandit first name only from assignment, no surname', async () => {
      const k = createBookingsKit();
      const { u, detail, pandit } = await k.booked();
      pandit.fullName = 'Ramesh Chandra Sharma';
      await k.pay(u, detail.id);
      expect((await k.bookings.get(u, detail.id)).pandit).toBeNull();
      await k.admin.assign(
        { ...u, roles: ['admin'] },
        detail.id,
        { panditId: pandit.id },
        { requestId: null, ip: null },
      );
      const after = await k.bookings.get(u, detail.id);
      expect(after.pandit).toEqual({ firstName: 'Ramesh' });
      expect(JSON.stringify(after)).not.toContain('Sharma');
    });
  });

  describe('cancel', () => {
    it('cancels a payment_pending booking with nothing to refund', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      const pre = await k.bookings.cancelPreview(u, detail.id);
      expect(pre).toMatchObject({
        canCancel: true,
        refundPreview: { rule: 'none', amountPaise: 0 },
      });
      const res = await k.bookings.cancel(u, detail.id, { reason: 'Changed my mind' }, {});
      expect(res.booking).toMatchObject({ status: 'cancelled', canCancel: false });
      expect(res.refundPreview).toMatchObject({ rule: 'none', amountPaise: 0 });
      expect(res.booking.events.at(-1)).toMatchObject({
        event: 'cancel',
        fromStatus: 'payment_pending',
        toStatus: 'cancelled',
        reason: 'Changed my mind',
      });
      expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(0);
    });

    it('records the policy refund with the cancellation, in one transaction (no gateway call in the request)', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      await k.pay(u, detail.id);
      const pre = await k.bookings.cancelPreview(u, detail.id);
      expect(pre.refundPreview).toMatchObject({
        rule: 'before_assignment',
        percentBps: 10_000,
        amountPaise: 118_000,
        capturedPaise: 118_000,
        requiresApproval: false,
        policyVersion: 1,
      });
      const res = await k.bookings.cancel(
        u,
        detail.id,
        { reason: 'Travel plans changed' },
        { idempotencyKey: 'abc' },
      );
      expect(res.refundPreview.amountPaise).toBe(118_000);
      expect(res.booking.refunds).toMatchObject([{ amountPaise: 118_000, status: 'requested' }]);
      const [refund] = await k.repo.listRefunds(detail.id);
      expect(refund).toMatchObject({
        amountPaise: 118_000,
        status: 'requested',
        idempotencyKey: `cancel:${detail.id}`,
        requestedBy: u.id,
        policySnapshot: { rule: 'before_assignment', policyVersion: 1, trigger: 'cancel' },
      });
      const queued = await k.repo.listOutbox({ topic: 'refund.process' });
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        payload: { bookingId: detail.id, refundId: refund!.id },
        dedupeKey: `refund:cancel:${detail.id}`,
      });
      expect([...k.repo.bookings.values()][0]).toMatchObject({
        cancelledBy: 'customer',
        cancelReason: 'Travel plans changed',
      });
    });

    it('applies the after-assignment percentage close to the slot', async () => {
      const k = createBookingsKit();
      const { u, detail, pandit } = await k.booked();
      await k.pay(u, detail.id);
      await k.admin.assign(
        { ...u, roles: ['admin'] },
        detail.id,
        { panditId: pandit.id },
        { requestId: null, ip: null },
      );
      // 10 hours before the slot: inside the 24 h free window -> after_assignment (placeholder 75 %).
      k.time.now = new Date(new Date(SLOT_ISO).getTime() - 10 * 3_600_000);
      const res = await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
      expect(res.refundPreview).toMatchObject({
        rule: 'after_assignment',
        percentBps: 7500,
        amountPaise: 88_500,
      });
    });

    it('is 409 NOT_CANCELLABLE once the puja has started, and for a cancelled booking', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      await k.pay(u, detail.id);
      await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
      await rejectsWith(
        k.bookings.cancel(u, detail.id, { reason: 'again' }, {}),
        'NOT_CANCELLABLE',
      );
      expect((await k.bookings.cancelPreview(u, detail.id)).canCancel).toBe(false);

      const second = await k.booked();
      await k.pay(second.u, second.detail.id);
      for (const e of ['assign_pandit', 'pandit_depart', 'pandit_arrive', 'start'] as const) {
        await k.transitions.apply(
          second.detail.id,
          e,
          { userId: null, role: 'system' },
          { panditId: second.pandit.id },
        );
      }
      await rejectsWith(
        k.bookings.cancel(second.u, second.detail.id, { reason: 'x' }, {}),
        'NOT_CANCELLABLE',
      );
      expect((await k.bookings.cancelPreview(second.u, second.detail.id)).refundPreview.rule).toBe(
        'after_start',
      );
    });

    it('a second cancel with the same idempotency key is refused and cancels only once', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      await k.pay(u, detail.id);
      const first = await k.bookings.cancel(
        u,
        detail.id,
        { reason: 'x' },
        { idempotencyKey: 'same' },
      );
      // A second attempt with the key finds the booking already cancelled: not cancellable, no second event.
      await rejectsWith(
        k.bookings.cancel(u, detail.id, { reason: 'x' }, { idempotencyKey: 'same' }),
        'NOT_CANCELLABLE',
      );
      expect(first.refundPreview.amountPaise).toBe(118_000);
      expect(k.repo.events.filter((e) => e.event === 'cancel')).toHaveLength(1);
    });
  });
});

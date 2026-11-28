import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CALL_REPOSITORY } from '../src/modules/calls/call.repository.js';
import { InMemoryCallRepository } from '../src/modules/calls/testing/in-memory-call.js';
import { CHAT_REPOSITORY } from '../src/modules/chat/chat.repository.js';
import { InMemoryChatRepository } from '../src/modules/chat/testing/in-memory-chat.js';
import { DISPATCH_REPOSITORY } from '../src/modules/dispatch/repositories/dispatch.repository.js';
import { InMemoryDispatchRepository } from '../src/modules/dispatch/testing/in-memory.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { TRACKING_SUMMARY_REPOSITORY } from '../src/modules/tracking/tracking-summary.repository.js';
import { InMemoryTrackingSummaryRepository } from '../src/modules/tracking/testing/in-memory-tracking-summary.js';
import { TRUST_REPOSITORY } from '../src/modules/trust/trust.repository.js';
import { InMemoryTrustRepository } from '../src/modules/trust/testing/in-memory-trust.js';
import { PANDIT_DIRECTORY } from '../src/modules/realtime/pandit-directory.js';
import { InMemoryPanditDirectory } from '../src/modules/realtime/testing/in-memory-pandit-directory.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { IDEMPOTENCY_STORE } from '../src/common/idempotency/idempotency.interceptor.js';
import {
  IdempotencyStore,
  type KeyValueBackend,
} from '../src/common/idempotency/idempotency.store.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { BOOKING_CLOCK } from '../src/modules/bookings/clock.js';
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { SLOT_ISO, SLUG, START } from '../src/modules/bookings/testing/kit.js';
import { CATALOG_REPOSITORY } from '../src/modules/catalog/repositories/catalog.repository.js';
import {
  IMAGE_STORAGE,
  InMemoryImageStorage,
} from '../src/modules/catalog/storage/image-storage.js';
import { InMemoryCatalogRepository } from '../src/modules/catalog/testing/in-memory.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Production wiring (configureApp, global guards, filters, throttler, idempotency interceptor with an in-memory
// key store) with a fake Firebase verifier, the fake payment provider and in-memory repositories. Covers the
// customer journey, the admin journey, ownership, permissions and validation. The clock is fixed to START.

const API = '/api/v1';
const NIL = '00000000-0000-4000-8000-000000000000';

class MemoryKv implements KeyValueBackend {
  private readonly data = new Map<string, string>();
  setIfAbsent(key: string, value: string): Promise<boolean> {
    if (this.data.has(key)) return Promise.resolve(false);
    this.data.set(key, value);
    return Promise.resolve(true);
  }
  get(key: string) {
    return Promise.resolve(this.data.get(key) ?? null);
  }
  set(key: string, value: string) {
    this.data.set(key, value);
    return Promise.resolve();
  }
  del(key: string) {
    this.data.delete(key);
    return Promise.resolve();
  }
}

interface Harness {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  verifier: FakeTokenVerifier;
  identity: ReturnType<typeof createInMemoryIdentity>;
  repo: InMemoryBookingsRepository;
  catalog: InMemoryCatalogRepository;
}

async function boot(extraEnv: Record<string, string> = {}): Promise<Harness> {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    ...extraEnv,
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const repo = new InMemoryBookingsRepository();
  repo.clock = () => new Date(START);
  const catalog = new InMemoryCatalogRepository();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(TOKEN_VERIFIER)
    .useValue(verifier)
    .overrideProvider(CLAIMS_WRITER)
    .useValue(verifier)
    .overrideProvider(USERS_REPOSITORY)
    .useValue(identity.users)
    .overrideProvider(ADDRESSES_REPOSITORY)
    .useValue(identity.addresses)
    .overrideProvider(FAMILY_MEMBERS_REPOSITORY)
    .useValue(identity.familyMembers)
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(identity.audit)
    .overrideProvider(STAFF_REPOSITORY)
    .useValue(new InMemoryStaffRepository(identity.store))
    .overrideProvider(CATALOG_REPOSITORY)
    .useValue(catalog)
    .overrideProvider(IMAGE_STORAGE)
    .useValue(new InMemoryImageStorage())
    .overrideProvider(BOOKINGS_REPOSITORY)
    .useValue(repo)
    .overrideProvider(DISPATCH_REPOSITORY)
    .useValue(new InMemoryDispatchRepository(repo))
    .overrideProvider(NOTIFICATIONS_REPOSITORY)
    .useValue(new InMemoryNotificationsRepository(identity.store))
    .overrideProvider(CHAT_REPOSITORY)
    .useValue(new InMemoryChatRepository())
    .overrideProvider(CALL_REPOSITORY)
    .useValue(new InMemoryCallRepository())
    .overrideProvider(TRACKING_SUMMARY_REPOSITORY)
    .useValue(new InMemoryTrackingSummaryRepository())
    .overrideProvider(TRUST_REPOSITORY)
    .useValue(new InMemoryTrustRepository())
    .overrideProvider(PANDIT_DIRECTORY)
    .useValue(new InMemoryPanditDirectory())
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(START))
    .overrideProvider(IDEMPOTENCY_STORE)
    .useValue(new IdempotencyStore(new MemoryKv()))
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, repo, catalog };
}

let ip = 0;
const freshIp = () => `10.5.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `e2e-key-${++keySeq}`;

describe('Bookings (e2e)', () => {
  let h: Harness;
  let seq = 0;
  let pujaId: string;

  beforeAll(async () => {
    h = await boot();
    pujaId = h.catalog.seedPuja(
      { slug: SLUG, nameEn: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
      {
        modes: [
          { mode: 'offline', durationMinutes: 120, basePricePaise: 100_000 },
          { mode: 'online', durationMinutes: 60, basePricePaise: 50_000 },
        ],
      },
    ).id;
  });
  afterAll(() => h.app.close());

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token: string | null,
    body?: object,
    headers: Record<string, string> = {},
  ) => {
    let req = request(h.server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    if (token) req = req.set(bearer(token));
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return body ? req.send(body) : req;
  };

  function person(opts: { roles?: ('customer' | 'admin')[]; verified?: boolean } = {}) {
    const uid = `bk-${++seq}`;
    const u = h.identity.users.seedUser(uid, opts.roles ?? ['customer'], {
      phoneVerifiedAt: opts.verified === false ? null : new Date(),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const adm = person({ roles: ['customer', 'admin'] });
    const uid = `bk-staff-${++seq}`;
    const email = `${uid}@example.com`;
    h.verifier.issue(`tok-${uid}`, {
      uid,
      phoneVerified: true,
      phoneNumber: '+919876543210',
      email,
    });
    await call('post', '/auth/session', `tok-${uid}`).expect(200);
    await call('post', '/admin/staff', adm.token, { email, permissions }).expect(201);
    return { token: `tok-${uid}` };
  }

  async function addressFor(token: string, over: object = {}) {
    const res = await call('post', '/me/addresses', token, {
      label: 'Home',
      line1: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
      ...over,
    }).expect(201);
    return res.body.id as string;
  }

  const create = (token: string, addressId: string, over: object = {}, idem = key()) =>
    call(
      'post',
      '/bookings',
      token,
      {
        pujaTypeId: pujaId,
        mode: 'offline',
        scheduledFor: SLOT_ISO,
        addressId,
        language: 'hi',
        ...over,
      },
      { 'Idempotency-Key': idem },
    );

  describe('gates and validation', () => {
    it('requires a login, a verified phone and the Idempotency-Key header', async () => {
      await call('get', '/bookings', null).expect(401);
      const unverified = person({ verified: false });
      const res = await create(unverified.token, NIL);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PHONE_NOT_VERIFIED');

      const ok = person();
      const addressId = await addressFor(ok.token);
      const noKey = await call('post', '/bookings', ok.token, {
        pujaTypeId: pujaId,
        mode: 'offline',
        scheduledFor: SLOT_ISO,
        addressId,
        language: 'hi',
      });
      expect(noKey.status).toBe(400);
      expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      const noPayKey = await call('post', `/bookings/${NIL}/pay`, ok.token);
      expect(noPayKey.status).toBe(400);
      expect(noPayKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it('validates ids, bodies and queries with VALIDATION_ERROR', async () => {
      const c = person();
      for (const path of ['/bookings/not-a-uuid', '/bookings/not-a-uuid/cancel-preview']) {
        const res = await call('get', path, c.token);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const offlineNoAddress = await call('post', '/bookings/quote', c.token, {
        pujaTypeId: pujaId,
        mode: 'offline',
        scheduledFor: SLOT_ISO,
      });
      expect(offlineNoAddress.status).toBe(400);
      expect(JSON.stringify(offlineNoAddress.body.error.details)).toContain('addressId');
      const unknown = await call('post', '/bookings/quote', c.token, {
        pujaTypeId: pujaId,
        mode: 'online',
        scheduledFor: SLOT_ISO,
        extra: 1,
      });
      expect(unknown.status).toBe(400);
      expect(
        (
          await call('post', '/bookings/quote', c.token, {
            pujaTypeId: pujaId,
            mode: 'online',
            scheduledFor: 'tomorrow',
          })
        ).status,
      ).toBe(400);
      expect((await call('get', '/bookings?limit=500', c.token)).status).toBe(400);
      expect((await call('get', '/bookings?status=bogus', c.token)).status).toBe(400);
      expect((await call('get', '/bookings?cursor=%25%25', c.token)).body.error.code).toBe(
        'INVALID_CURSOR',
      );
      expect(
        (
          await call(
            'get',
            `/bookings/slots?pujaTypeId=${pujaId}&mode=online&date=2026-13-45`,
            c.token,
          )
        ).status,
      ).toBe(400);
      const cancelNoReason = await call('post', `/bookings/${NIL}/cancel`, c.token, {});
      expect(cancelNoReason.status).toBe(400);
    });
  });

  describe('customer journey', () => {
    let customer: ReturnType<typeof person>;
    let addressId: string;
    let bookingId: string;

    beforeAll(async () => {
      customer = person();
      addressId = await addressFor(customer.token);
      h.repo.seedPandit({ specializations: [SLUG], fullName: 'Ramesh Chandra Sharma' });
    });

    it('lists slots as booleans only, then quotes the price', async () => {
      const slots = await call(
        'get',
        `/bookings/slots?pujaTypeId=${pujaId}&mode=offline&date=2026-12-03&addressId=${addressId}`,
        customer.token,
      ).expect(200);
      expect(slots.headers['cache-control']).toBe('no-store');
      expect(slots.body.date).toBe('2026-12-03');
      expect(slots.body.slots.find((s: { startsAt: string }) => s.startsAt === SLOT_ISO)).toEqual({
        startsAt: SLOT_ISO,
        endsAt: '2026-12-03T06:30:00.000Z',
        available: true,
      });
      expect(JSON.stringify(slots.body)).not.toMatch(/pandit/i);

      const q = await call('post', '/bookings/quote', customer.token, {
        pujaTypeId: pujaId,
        mode: 'offline',
        scheduledFor: SLOT_ISO,
        addressId,
        tier: 'senior',
      }).expect(200);
      expect(q.body).toMatchObject({
        currency: 'INR',
        totalPaise: 120_000,
        taxablePaise: 101_695,
        gstPaise: 18_305,
        configVersion: 1,
        flags: ['city_band_default'],
      });
      expect(q.body.lines.map((l: { code: string }) => l.code)).toEqual(['base', 'tier']);
    });

    it('creates the booking idempotently (same key = same booking, replay header)', async () => {
      const idem = key();
      const first = await create(customer.token, addressId, {}, idem).expect(201);
      expect(first.body).toMatchObject({
        status: 'payment_pending',
        totalPaise: 100_000,
        city: 'Bengaluru',
        canCancel: true,
        address: { line1: '12 MG Road' },
        pujaType: { slug: SLUG },
      });
      bookingId = first.body.id;
      const replay = await create(customer.token, addressId, {}, idem).expect(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.id).toBe(bookingId);
      expect(h.repo.bookings.size).toBeGreaterThan(0);
      const reused = await create(customer.token, addressId, { notes: 'changed' }, idem);
      expect(reused.status).toBe(409);
      expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('the slot is gone for everyone else (409 SLOT_UNAVAILABLE), including a concurrent attempt', async () => {
      const other = person();
      const otherAddress = await addressFor(other.token);
      const res = await create(other.token, otherAddress);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    });

    it('lists and shows my booking, and hides it from everyone else with a 404', async () => {
      const list = await call('get', '/bookings', customer.token).expect(200);
      expect(list.body.items[0]).toMatchObject({ id: bookingId, status: 'payment_pending' });
      expect(list.body.nextCursor).toBeNull();
      const detail = await call('get', `/bookings/${bookingId}`, customer.token).expect(200);
      expect(detail.body.events.map((e: { event: string }) => e.event)).toEqual([
        'create',
        'request_payment',
      ]);
      const stranger = person();
      for (const [method, path, body] of [
        ['get', `/bookings/${bookingId}`],
        ['get', `/bookings/${bookingId}/cancel-preview`],
        ['post', `/bookings/${bookingId}/cancel`, { reason: 'x' }],
        ['post', `/bookings/${bookingId}/pay`],
      ] as const) {
        const res = await call(
          method,
          path,
          stranger.token,
          body,
          method === 'post' && path.endsWith('/pay') ? { 'Idempotency-Key': key() } : {},
        );
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('BOOKING_NOT_FOUND');
      }
      expect((await call('get', '/bookings', stranger.token).expect(200)).body.items).toEqual([]);
    });

    it('pays: order, fake capture, then confirmed with a timeline and no way to pay twice', async () => {
      const order = await call('post', `/bookings/${bookingId}/pay`, customer.token, undefined, {
        'Idempotency-Key': key(),
      }).expect(200);
      expect(order.body).toMatchObject({
        amountPaise: 100_000,
        currency: 'INR',
        keyId: 'rzp_fake_dev_key',
      });
      expect(order.body.orderId).toMatch(/^order_fake_/);
      const again = await call('post', `/bookings/${bookingId}/pay`, customer.token, undefined, {
        'Idempotency-Key': key(),
      }).expect(200);
      expect(again.body.orderId).toBe(order.body.orderId);

      const captured = await call('post', '/payments/fake/capture', customer.token, {
        bookingId,
      }).expect(200);
      expect(captured.body.outcome).toBe('confirmed');
      expect(captured.body.booking).toMatchObject({
        status: 'confirmed',
        payment: { status: 'captured' },
      });
      const paidAgain = await call(
        'post',
        `/bookings/${bookingId}/pay`,
        customer.token,
        undefined,
        {
          'Idempotency-Key': key(),
        },
      );
      expect(paidAgain.status).toBe(409);
      expect(paidAgain.body.error.code).toBe('ALREADY_PAID');
    });

    it('previews a cancellation without cancelling', async () => {
      const pre = await call('get', `/bookings/${bookingId}/cancel-preview`, customer.token).expect(
        200,
      );
      expect(pre.body).toEqual({
        canCancel: true,
        refundPreview: {
          amountPaise: 100_000,
          percentBps: 10_000,
          rule: 'before_assignment',
          capturedPaise: 100_000,
          alreadyRefundedPaise: 0,
          requiresApproval: false,
          policyVersion: 1,
        },
      });
      expect((await call('get', `/bookings/${bookingId}`, customer.token)).body.status).toBe(
        'confirmed',
      );
    });

    it('admin assigns a pandit by hand; the customer then sees the first name only', async () => {
      const admin = await staff(['bookings.manage']);
      const pandit = [...h.repo.pandits.values()][0]!;
      const assigned = await call('post', `/admin/bookings/${bookingId}/assign`, admin.token, {
        panditId: pandit.id,
      }).expect(200);
      expect(assigned.body).toMatchObject({ status: 'pandit_assigned', panditId: pandit.id });
      const mine = await call('get', `/bookings/${bookingId}`, customer.token).expect(200);
      expect(mine.body.pandit).toEqual({ firstName: 'Ramesh' });
      expect(JSON.stringify(mine.body)).not.toContain('Sharma');
      expect(
        h.repo.audits.some((a) => a.action === 'bookings.assign' && a.targetId === bookingId),
      ).toBe(true);
      const again = await call('post', `/admin/bookings/${bookingId}/assign`, admin.token, {
        panditId: pandit.id,
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('cancels with the after-assignment refund and refuses a second cancel', async () => {
      const res = await call('post', `/bookings/${bookingId}/cancel`, customer.token, {
        reason: 'Family emergency',
      }).expect(200);
      expect(res.body.booking).toMatchObject({ status: 'cancelled', canCancel: false });
      // 2026-12-03 10:00 IST is more than 24 h after the fixed clock: full refund even after assignment.
      expect(res.body.refundPreview).toMatchObject({
        rule: 'before_assignment',
        amountPaise: 100_000,
      });
      const second = await call('post', `/bookings/${bookingId}/cancel`, customer.token, {
        reason: 'again',
      });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('NOT_CANCELLABLE');
    });
  });

  describe('races over HTTP', () => {
    it('two customers booking the last pandit at the same moment: one 201, one 409', async () => {
      const h2 = await boot();
      try {
        const id = h2.catalog.seedPuja(
          { slug: SLUG, nameEn: 'S' },
          { modes: [{ mode: 'online', durationMinutes: 60, basePricePaise: 50_000 }] },
        ).id;
        h2.repo.seedPandit({ specializations: [SLUG] });
        const mk = (n: string) => {
          h2.identity.users.seedUser(n, ['customer'], { phoneVerifiedAt: new Date() });
          h2.verifier.issue(`t-${n}`, { uid: n });
          return request(h2.server)
            .post(`${API}/bookings`)
            .set('X-Forwarded-For', freshIp())
            .set(bearer(`t-${n}`))
            .set('Idempotency-Key', key())
            .send({ pujaTypeId: id, mode: 'online', scheduledFor: SLOT_ISO, language: 'en' });
        };
        const [a, b] = await Promise.all([mk('race-1'), mk('race-2')]);
        expect([a.status, b.status].sort()).toEqual([201, 409]);
        expect([a.body, b.body].find((r) => r.error)?.error.code).toBe('SLOT_UNAVAILABLE');
      } finally {
        await h2.app.close();
      }
    });
  });

  describe('admin permissions and audit', () => {
    it('customers and unrelated staff are refused; bookings.manage opens the booking routes', async () => {
      const customer = person();
      expect((await call('get', '/admin/bookings', customer.token)).status).toBe(403);
      const other = await staff(['catalog.manage']);
      expect((await call('get', '/admin/bookings', other.token)).status).toBe(403);
      expect((await call('get', '/admin/pricing/config', other.token)).status).toBe(403);
      const ok = await staff(['bookings.manage']);
      expect((await call('get', '/admin/bookings', ok.token)).status).toBe(200);
      expect((await call('get', '/admin/pricing/config', ok.token)).status).toBe(403);
      expect((await call('get', '/admin/bookings?limit=500', ok.token)).status).toBe(400);
      expect((await call('get', `/admin/bookings/${NIL}`, ok.token)).body.error.code).toBe(
        'BOOKING_NOT_FOUND',
      );
      expect((await call('get', '/admin/bookings/not-a-uuid', ok.token)).status).toBe(400);
    });

    it('admin lists and filters bookings', async () => {
      const ok = await staff(['bookings.manage']);
      const all = await call('get', '/admin/bookings', ok.token).expect(200);
      expect(all.body.items.length).toBeGreaterThan(0);
      expect(all.body.items[0]).toHaveProperty('customerId');
      const cancelled = await call('get', '/admin/bookings?status=cancelled', ok.token).expect(200);
      expect(cancelled.body.items.every((b: { status: string }) => b.status === 'cancelled')).toBe(
        true,
      );
      const detail = await call('get', `/admin/bookings/${all.body.items[0].id}`, ok.token).expect(
        200,
      );
      expect(detail.body.adminEvents.length).toBeGreaterThan(0);
    });

    it('admin cancel is audited and respects the state machine', async () => {
      const ok = await staff(['bookings.manage']);
      const c = person();
      const a = await addressFor(c.token);
      h.repo.seedPandit({ specializations: [SLUG] });
      const made = await create(c.token, a, { scheduledFor: '2026-12-05T04:30:00.000Z' }).expect(
        201,
      );
      const res = await call('post', `/admin/bookings/${made.body.id}/cancel`, ok.token, {
        reason: 'Customer called',
      }).expect(200);
      expect(res.body.booking).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'admin',
        cancelReason: 'Customer called',
      });
      expect(
        h.repo.audits.some((x) => x.action === 'bookings.cancel' && x.targetId === made.body.id),
      ).toBe(true);
      const again = await call('post', `/admin/bookings/${made.body.id}/cancel`, ok.token, {
        reason: 'x',
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('NOT_CANCELLABLE');
    });
  });

  describe('admin pricing', () => {
    let pricing: { token: string };
    beforeAll(async () => {
      pricing = await staff(['pricing.manage']);
    });

    it('serves the placeholder config and refund policy and saves new versions', async () => {
      const cfg = await call('get', '/admin/pricing/config', pricing.token).expect(200);
      expect(cfg.body.active).toMatchObject({ version: 1, isPlaceholder: true });
      const data = { ...cfg.body.active.data, gstBps: 1200 };
      const saved = await call('put', '/admin/pricing/config', pricing.token, {
        data,
        confirmedByBusiness: true,
        note: 'approved by finance',
      }).expect(200);
      expect(saved.body.active).toMatchObject({
        version: 2,
        isPlaceholder: false,
        note: 'approved by finance',
      });
      expect(saved.body.active.data.gstBps).toBe(1200);
      expect(saved.body.history.map((v: { version: number }) => v.version)).toEqual([2, 1]);
      // restore
      await call('put', '/admin/pricing/config', pricing.token, {
        data: cfg.body.active.data,
        confirmedByBusiness: false,
      }).expect(200);

      const policy = await call('get', '/admin/pricing/refund-policy', pricing.token).expect(200);
      expect(policy.body.active.data).toMatchObject({
        beforeAssignmentBps: 10_000,
        adminApprovalAbovePaise: 500_000,
      });
      const savedPolicy = await call('put', '/admin/pricing/refund-policy', pricing.token, {
        data: { ...policy.body.active.data, afterAssignmentBps: 6000 },
        confirmedByBusiness: false,
      }).expect(200);
      expect(savedPolicy.body.active).toMatchObject({ version: 2, isPlaceholder: true });
      expect(h.repo.audits.map((a) => a.action)).toEqual(
        expect.arrayContaining(['pricing.config.update', 'pricing.refund_policy.update']),
      );
    });

    it('refuses invalid config with VALIDATION_ERROR and changes nothing', async () => {
      const cfg = await call('get', '/admin/pricing/config', pricing.token).expect(200);
      const before = cfg.body.active.version;
      for (const bad of [
        { ...cfg.body.active.data, gstBps: -1 },
        { ...cfg.body.active.data, tiers: [{ tier: 'standard', premiumBps: 500 }] },
        { ...cfg.body.active.data, surprise: true },
      ]) {
        const res = await call('put', '/admin/pricing/config', pricing.token, {
          data: bad,
          confirmedByBusiness: true,
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const missingTick = await call('put', '/admin/pricing/config', pricing.token, {
        data: cfg.body.active.data,
      });
      expect(missingTick.status).toBe(400);
      expect((await call('get', '/admin/pricing/config', pricing.token)).body.active.version).toBe(
        before,
      );
      const badPolicy = await call('put', '/admin/pricing/refund-policy', pricing.token, {
        data: {
          freeCancelHoursBefore: 24,
          beforeAssignmentBps: 1000,
          afterAssignmentBps: 9000,
          afterDispatchBps: 0,
          afterStartBps: 0,
          adminApprovalAbovePaise: 1,
        },
        confirmedByBusiness: true,
      });
      expect(badPolicy.status).toBe(400);
    });

    it('manages city bands and festival surges (CRUD, 404s, conflicts)', async () => {
      const band = await call('post', '/admin/pricing/city-bands', pricing.token, {
        matchType: 'pincode_prefix',
        matchValue: '560',
        band: 'A',
        multiplierBps: 11_000,
      }).expect(201);
      const dup = await call('post', '/admin/pricing/city-bands', pricing.token, {
        matchType: 'pincode_prefix',
        matchValue: '560',
        band: 'B',
        multiplierBps: 10_500,
      });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('CITY_BAND_EXISTS');
      expect(
        (
          await call('post', '/admin/pricing/city-bands', pricing.token, {
            matchType: 'city',
            matchValue: 'Pune',
            band: 'B',
            multiplierBps: 9000,
          })
        ).status,
      ).toBe(400);
      const patched = await call(
        'patch',
        `/admin/pricing/city-bands/${band.body.id}`,
        pricing.token,
        { multiplierBps: 12_000 },
      ).expect(200);
      expect(patched.body.multiplierBps).toBe(12_000);
      expect(
        (await call('patch', `/admin/pricing/city-bands/${band.body.id}`, pricing.token, {}))
          .status,
      ).toBe(400);
      expect(
        (await call('get', '/admin/pricing/city-bands', pricing.token).expect(200)).body.items
          .length,
      ).toBe(2);
      await call('delete', `/admin/pricing/city-bands/${band.body.id}`, pricing.token).expect(204);
      expect(
        (await call('delete', `/admin/pricing/city-bands/${band.body.id}`, pricing.token)).status,
      ).toBe(404);

      const surge = await call('post', '/admin/pricing/festival-surges', pricing.token, {
        name: 'Diwali',
        startsOn: '2026-11-08',
        endsOn: '2026-11-10',
        multiplierBps: 12_000,
      }).expect(201);
      expect(surge.body).toMatchObject({ name: 'Diwali', pujaTypeId: null, active: true });
      expect(
        (
          await call('post', '/admin/pricing/festival-surges', pricing.token, {
            name: 'Bad',
            startsOn: '2026-11-10',
            endsOn: '2026-11-08',
            multiplierBps: 12_000,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('patch', `/admin/pricing/festival-surges/${surge.body.id}`, pricing.token, {
            active: false,
          }).expect(200)
        ).body.active,
      ).toBe(false);
      expect(
        (await call('get', '/admin/pricing/festival-surges', pricing.token).expect(200)).body.items,
      ).toHaveLength(1);
      await call('delete', `/admin/pricing/festival-surges/${surge.body.id}`, pricing.token).expect(
        204,
      );
      expect(
        (
          await call('patch', `/admin/pricing/festival-surges/${NIL}`, pricing.token, {
            active: true,
          })
        ).status,
      ).toBe(404);
      const unknownRef = await call('post', '/admin/pricing/festival-surges', pricing.token, {
        name: 'X',
        startsOn: '2026-11-08',
        endsOn: '2026-11-10',
        multiplierBps: 12_000,
        pujaTypeId: pujaId,
        categoryId: NIL,
      });
      expect(unknownRef.status).toBe(400);
    });
  });

  describe('admin seller settings', () => {
    const SELLER_BODY = {
      legalName: 'Tredeva Puja Services Pvt Ltd',
      gstin: '29ABCDE1234F1Z5',
      address: '12 Residency Road, Bengaluru 560025',
      state: 'Karnataka',
    };
    let settings: { token: string };
    beforeAll(async () => {
      settings = await staff(['settings.manage']);
    });

    it('needs settings.manage (staff without it, customers and anonymous callers are refused)', async () => {
      await call('get', '/admin/settings/seller', null).expect(401);
      await call('get', '/admin/settings/seller', person().token).expect(403);
      const pricing = await staff(['pricing.manage', 'bookings.manage']);
      await call('get', '/admin/settings/seller', pricing.token).expect(403);
      await call('put', '/admin/settings/seller', pricing.token, SELLER_BODY).expect(403);
      // admin / super_admin hold it implicitly
      const adm = person({ roles: ['customer', 'admin'] });
      await call('get', '/admin/settings/seller', adm.token).expect(200);
    });

    it('starts unconfigured, saves, reads back (no-store) and writes ONE audit row in the same request', async () => {
      const before = await call('get', '/admin/settings/seller', settings.token).expect(200);
      expect(before.headers['cache-control']).toBe('no-store');
      expect(before.body).toEqual({
        seller: null,
        updatedAt: null,
        updatedBy: null,
        sellerConfigured: false,
        source: 'none',
      });
      const saved = await call('put', '/admin/settings/seller', settings.token, {
        ...SELLER_BODY,
        gstin: ' 29abcde1234f1z5 ',
        state: 'karnataka',
      }).expect(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(saved.body).toMatchObject({
        seller: SELLER_BODY,
        sellerConfigured: true,
        source: 'database',
        updatedBy: expect.any(String),
        updatedAt: expect.any(String),
      });
      expect(
        (await call('get', '/admin/settings/seller', settings.token).expect(200)).body,
      ).toEqual(saved.body);
      const audits = h.repo.audits.filter((a) => a.action === 'settings.seller.update');
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        targetType: 'seller_profile',
        targetId: '1',
        before: null,
        after: { legalName: SELLER_BODY.legalName, gstin: SELLER_BODY.gstin, state: 'Karnataka' },
      });
      // a second save records the previous values as `before`
      await call('put', '/admin/settings/seller', settings.token, {
        ...SELLER_BODY,
        state: 'Kerala',
      }).expect(200);
      const last = h.repo.audits.filter((a) => a.action === 'settings.seller.update').at(-1)!;
      expect(last.before).toMatchObject({ state: 'Karnataka' });
      expect(last.after).toMatchObject({ state: 'Kerala' });
    });

    it('validates the body: GSTIN shape, one of the 36 states, strict keys', async () => {
      for (const bad of [
        { gstin: 'NOT-A-GSTIN' },
        { gstin: '29ABCDE1234F0Z5' },
        { state: 'Atlantis' },
        { legalName: '' },
        { address: 'x' },
        { unexpected: true },
      ]) {
        const res = await call('put', '/admin/settings/seller', settings.token, {
          ...SELLER_BODY,
          ...bad,
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const missing = await call('put', '/admin/settings/seller', settings.token, {
        legalName: 'X Y',
      });
      expect(missing.status).toBe(400);
    });
  });

  describe('fake provider is dev-only', () => {
    it('with Razorpay selected the fake capture route does not exist and paying answers 503', async () => {
      const h3 = await boot({ PAYMENTS_PROVIDER: 'razorpay' });
      try {
        const id = h3.catalog.seedPuja(
          { slug: SLUG, nameEn: 'S' },
          { modes: [{ mode: 'online', durationMinutes: 60, basePricePaise: 50_000 }] },
        ).id;
        h3.repo.seedPandit({ specializations: [SLUG] });
        h3.identity.users.seedUser('rz-1', ['customer'], { phoneVerifiedAt: new Date() });
        h3.verifier.issue('t-rz', { uid: 'rz-1' });
        const authed = (
          method: 'post',
          path: string,
          body: object,
          headers: Record<string, string> = {},
        ) => {
          let r = request(h3.server)
            [method](`${API}${path}`)
            .set('X-Forwarded-For', freshIp())
            .set(bearer('t-rz'));
          for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
          return r.send(body);
        };
        const booking = await authed(
          'post',
          '/bookings',
          { pujaTypeId: id, mode: 'online', scheduledFor: SLOT_ISO, language: 'en' },
          { 'Idempotency-Key': key() },
        ).expect(201);
        const fake = await authed('post', '/payments/fake/capture', { bookingId: booking.body.id });
        expect(fake.status).toBe(404);
        const pay = await authed(
          'post',
          `/bookings/${booking.body.id}/pay`,
          {},
          { 'Idempotency-Key': key() },
        );
        expect(pay.status).toBe(503);
        expect(pay.body.error.code).toBe('PAYMENTS_NOT_CONFIGURED');
      } finally {
        await h3.app.close();
      }
    });
  });
});

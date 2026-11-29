import { createHmac } from 'node:crypto';
import { Test } from '@nestjs/testing';
import request from 'supertest';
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
import { PAYMENT_PROVIDER } from '../src/modules/bookings/payments/payment-provider.js';
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { CHADAWA_REPOSITORY } from '../src/modules/chadawa/repositories/chadawa.repository.js';
import { InMemoryChadawaRepository } from '../src/modules/chadawa/testing/in-memory.js';
import { TEMPLE_PUJAS_REPOSITORY } from '../src/modules/temple-pujas/repositories/temple-pujas.repository.js';
import { InMemoryTemplePujasRepository } from '../src/modules/temple-pujas/testing/in-memory.js';
import {
  RazorpayStub,
  STUB_KEY_ID,
  STUB_KEY_SECRET,
} from '../src/modules/bookings/testing/razorpay-stub.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { SLUG, START } from '../src/modules/bookings/testing/kit.js';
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
import { type InlineQueue } from '../src/queue/inline-queue.js';
import { JOB_QUEUE } from '../src/queue/job-queue.js';

// Production wiring (configureApp: raw webhook parser, global guards, throttler, filters, idempotency interceptor,
// the real QueueModule/WorkersModule with the in-process queue) with a fake Firebase verifier, in-memory repositories
// and the REAL RazorpayProvider pointed at a local HTTP stub of Razorpay. Nothing here reaches the real Razorpay.

const API = '/api/v1';
const WEBHOOK = `${API}/webhooks/razorpay`;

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

const stub = new RazorpayStub();

async function boot(extraEnv: Record<string, string> = {}) {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    PAYMENTS_PROVIDER: 'razorpay',
    RAZORPAY_KEY_ID: STUB_KEY_ID,
    RAZORPAY_KEY_SECRET: STUB_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: 'stub_webhook_secret_for_tests',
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
    // An order that is not a booking is offered to the temple owners (Phase 7): they need a repository to say "not mine".
    .overrideProvider(CHADAWA_REPOSITORY)
    .useValue(new InMemoryChadawaRepository(repo))
    .overrideProvider(TEMPLE_PUJAS_REPOSITORY)
    .useValue(new InMemoryTemplePujasRepository(repo))
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(START))
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(stub.provider())
    .overrideProvider(IDEMPOTENCY_STORE)
    .useValue(new IdempotencyStore(new MemoryKv()))
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, repo, catalog };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.7.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `pay-e2e-key-${++keySeq}`;

describe('Payments (e2e, Razorpay stub over HTTP)', () => {
  let h: Harness;
  let seq = 0;
  let pujaId: string;
  const settle = () => h.app.get<InlineQueue>(JOB_QUEUE).idle();

  beforeAll(async () => {
    await stub.start();
    h = await boot();
    pujaId = h.catalog.seedPuja(
      { slug: SLUG, nameEn: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
      { modes: [{ mode: 'offline', durationMinutes: 120, basePricePaise: 100_000 }] },
    ).id;
    h.repo.seedPandit({ specializations: [SLUG] });
  });
  afterAll(async () => {
    await h.app.close();
    await stub.stop();
  });

  const call = (
    method: 'get' | 'post',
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

  function person(roles: ('customer' | 'admin')[] = ['customer']) {
    const uid = `pay-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, { phoneVerifiedAt: new Date() });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const adm = person(['customer', 'admin']);
    const uid = `pay-staff-${++seq}`;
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

  /** A customer with a payment_pending booking and an open Razorpay order (created through the stub). */
  let day = 9;
  async function pending(slot = `2026-12-${String(++day).padStart(2, '0')}T04:30:00.000Z`) {
    const c = person();
    const address = await call('post', '/me/addresses', c.token, {
      label: 'Home',
      line1: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
    }).expect(201);
    const booking = await call(
      'post',
      '/bookings',
      c.token,
      {
        pujaTypeId: pujaId,
        mode: 'offline',
        scheduledFor: slot,
        addressId: address.body.id,
        language: 'hi',
      },
      { 'Idempotency-Key': key() },
    ).expect(201);
    const order = await call('post', `/bookings/${booking.body.id}/pay`, c.token, undefined, {
      'Idempotency-Key': key(),
    }).expect(200);
    return {
      c,
      bookingId: booking.body.id as string,
      order: order.body as { orderId: string; keyId: string; amountPaise: number },
    };
  }

  const hook = (w: ReturnType<RazorpayStub['webhook']>, ipAddr = freshIp()) =>
    request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', ipAddr)
      .set(w.headers)
      .send(w.body.toString('utf8'));
  const bookingStatus = async (c: { token: string }, id: string) =>
    (await call('get', `/bookings/${id}`, c.token).expect(200)).body as {
      status: string;
      events: { event: string }[];
    };

  it('POST /bookings/:id/pay creates a real order at the gateway with receipt = booking id and the booking code in the notes', async () => {
    const { bookingId, order } = await pending();
    expect(order.keyId).toBe(STUB_KEY_ID);
    expect(order.amountPaise).toBe(100_000);
    expect(stub.orders.get(order.orderId)).toMatchObject({
      receipt: bookingId,
      currency: 'INR',
      amount: 100_000,
      notes: { bookingCode: expect.stringMatching(/^TP-/) },
    });
  });

  it('checkout callback: /payments/verify confirms the booking, the webhook afterwards is a no-op', async () => {
    const { c, bookingId, order } = await pending();
    const { payment, signature } = stub.pay(order.orderId);
    const verified = await call('post', '/payments/verify', c.token, {
      bookingId,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    }).expect(200);
    expect(verified.headers['cache-control']).toBe('no-store');
    expect(verified.body).toMatchObject({
      id: bookingId,
      status: 'confirmed',
      payment: { status: 'captured', method: 'upi' },
    });

    const res = await hook(stub.webhook('payment.captured', { payment }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'accepted' });
    await settle();
    const after = await bookingStatus(c, bookingId);
    expect(after.status).toBe('confirmed');
    expect(after.events.filter((e) => e.event === 'payment_captured')).toHaveLength(1);
  });

  it('the webhook alone finalises (no browser callback), and needs no login', async () => {
    const { c, bookingId, order } = await pending('2026-12-04T04:30:00.000Z');
    const { payment } = stub.pay(order.orderId);
    const res = await hook(stub.webhook('payment.captured', { payment }));
    expect(res.status).toBe(200);
    await settle();
    expect((await bookingStatus(c, bookingId)).status).toBe('confirmed');
  });

  it('duplicate delivery x5 over HTTP: one capture, one payment_captured event, 200 every time', async () => {
    const { c, bookingId, order } = await pending('2026-12-05T04:30:00.000Z');
    const { payment } = stub.pay(order.orderId);
    const w = stub.webhook('payment.captured', { payment });
    const statuses: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await hook(w);
      expect(r.status).toBe(200);
      statuses.push((r.body as { status: string }).status);
    }
    await settle();
    expect(statuses).toEqual(['accepted', 'duplicate', 'duplicate', 'duplicate', 'duplicate']);
    const b = await bookingStatus(c, bookingId);
    expect(b.status).toBe('confirmed');
    expect(b.events.filter((e) => e.event === 'payment_captured')).toHaveLength(1);
  });

  describe('signature and raw body', () => {
    it('400 WEBHOOK_SIGNATURE_INVALID for a wrong or missing signature; nothing is stored', async () => {
      const before = h.repo.webhookEvents.size;
      const w = stub.webhook('payment.captured', { payment: { id: 'pay_x', order_id: 'order_x' } });
      const wrong = await hook({
        ...w,
        headers: { ...w.headers, 'x-razorpay-signature': 'a'.repeat(64) },
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error).toMatchObject({
        code: 'WEBHOOK_SIGNATURE_INVALID',
        requestId: expect.any(String),
      });
      const noSig = Object.fromEntries(
        Object.entries(w.headers).filter(([k]) => k !== 'x-razorpay-signature'),
      );
      expect((await hook({ ...w, headers: noSig })).status).toBe(400);
      expect(h.repo.webhookEvents.size).toBe(before);
    });

    it('the HMAC is over the exact bytes: the same JSON re-serialised with other whitespace is rejected', async () => {
      const w = stub.webhook('payment.failed', { payment: { id: 'pay_y', order_id: 'order_y' } });
      const reformatted = Buffer.from(JSON.stringify(JSON.parse(w.body.toString()), null, 2));
      const bad = await request(h.server)
        .post(WEBHOOK)
        .set('X-Forwarded-For', freshIp())
        .set(w.headers)
        .send(reformatted.toString('utf8'));
      expect(bad.status).toBe(400);
      expect((await hook(w)).status).toBe(200);
    });

    it('works whatever the content type, and rejects an oversized body with 413 in the error envelope', async () => {
      const w = stub.webhook('refund.processed', { refund: { id: 'rfnd_ct' } });
      const odd = await request(h.server)
        .post(WEBHOOK)
        .set('X-Forwarded-For', freshIp())
        .set({ ...w.headers, 'content-type': 'text/plain' })
        .send(w.body.toString('utf8'));
      expect(odd.status).toBe(200);
      const big = await request(h.server)
        .post(WEBHOOK)
        .set('X-Forwarded-For', freshIp())
        .set('content-type', 'application/json')
        .send(' '.repeat(300 * 1024));
      expect(big.status).toBe(413);
      expect(big.body.error.code).toBe('WEBHOOK_TOO_LARGE');
    });

    it('400 WEBHOOK_PAYLOAD_INVALID for an empty body or a signed non-event', async () => {
      const empty = await request(h.server)
        .post(WEBHOOK)
        .set('X-Forwarded-For', freshIp())
        .set('x-razorpay-signature', 'x');
      expect(empty.status).toBe(400);
      expect(empty.body.error.code).toBe('WEBHOOK_PAYLOAD_INVALID');
      const body = Buffer.from('{"hello":"world"}');
      const sig = createHmac('sha256', 'stub_webhook_secret_for_tests').update(body).digest('hex');
      const res = await request(h.server)
        .post(WEBHOOK)
        .set('X-Forwarded-For', freshIp())
        .set({ 'content-type': 'application/json', 'x-razorpay-signature': sig })
        .send(body.toString('utf8'));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('WEBHOOK_PAYLOAD_INVALID');
    });

    it('other routes still parse JSON normally (the raw parser is mounted for this path only)', async () => {
      const c = person();
      const res = await call('post', '/payments/verify', c.token, { nope: 1 });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /payments/verify gates', () => {
    it('requires a login and a valid body', async () => {
      expect((await call('post', '/payments/verify', null, {})).status).toBe(401);
      const c = person();
      const res = await call('post', '/payments/verify', c.token, { bookingId: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it("400 PAYMENT_SIGNATURE_INVALID for a forged signature; 404 for someone else's booking; nothing changes", async () => {
      const { c, bookingId, order } = await pending('2026-12-06T04:30:00.000Z');
      const { payment, signature } = stub.pay(order.orderId);
      const body = {
        bookingId,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: payment.id,
        razorpaySignature: signature,
      };
      const forged = await call('post', '/payments/verify', c.token, {
        ...body,
        razorpaySignature: 'f'.repeat(64),
      });
      expect(forged.status).toBe(400);
      expect(forged.body.error.code).toBe('PAYMENT_SIGNATURE_INVALID');
      const other = person();
      const notYours = await call('post', '/payments/verify', other.token, body);
      expect(notYours.status).toBe(404);
      expect(notYours.body.error.code).toBe('BOOKING_NOT_FOUND');
      expect((await bookingStatus(c, bookingId)).status).toBe('payment_pending');
    });

    it('amount mismatch at the gateway is 409 PAYMENT_AMOUNT_MISMATCH', async () => {
      const { c, bookingId, order } = await pending('2026-12-07T04:30:00.000Z');
      const { payment, signature } = stub.pay(order.orderId, { amount: 500 });
      const res = await call('post', '/payments/verify', c.token, {
        bookingId,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: payment.id,
        razorpaySignature: signature,
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');
    });

    it('a gateway outage during verify is 503 PAYMENT_PROVIDER_UNAVAILABLE, and the booking is untouched', async () => {
      const { c, bookingId, order } = await pending('2026-12-08T04:30:00.000Z');
      const { payment, signature } = stub.pay(order.orderId);
      stub.failNext = { status: 503, count: 10 };
      const res = await call('post', '/payments/verify', c.token, {
        bookingId,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: payment.id,
        razorpaySignature: signature,
      });
      stub.failNext = null;
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
      expect((await bookingStatus(c, bookingId)).status).toBe('payment_pending');
    });
  });

  describe('throttling', () => {
    it('the webhook is exempt from the small default limit but still bounded (600 per minute per IP)', async () => {
      const low = await boot({ RATE_LIMIT_MAX: '3' });
      try {
        const fire = () =>
          request(low.server)
            .post(WEBHOOK)
            .set('X-Forwarded-For', '10.99.0.1')
            .set({ 'x-razorpay-signature': 'x', 'content-type': 'application/json' })
            .send('{}');
        const codes: number[] = [];
        for (let i = 0; i < 610; i++) codes.push((await fire()).status);
        expect(codes.slice(0, 600).every((s) => s === 400)).toBe(true); // invalid signature, NOT 429 after 3
        expect(codes.slice(600).every((s) => s === 429)).toBe(true);
      } finally {
        await low.app.close();
      }
    }, 60_000);
  });

  describe('admin: webhook triage', () => {
    it('lists stored webhooks by status and replays one, audited; needs bookings.manage', async () => {
      const w = stub.webhook('payment.captured', {
        payment: { id: 'pay_dead', order_id: 'order_dead', amount: 1, status: 'captured' },
      });
      await hook(w);
      await settle();
      await h.repo.markWebhookFailed(w.eventId, 'simulated outage', true);

      expect((await call('get', '/admin/payments/webhooks?status=dead', null)).status).toBe(401);
      expect(
        (await call('get', '/admin/payments/webhooks?status=dead', person().token)).status,
      ).toBe(403);
      const nobody = await staff(['catalog.manage']);
      expect((await call('get', '/admin/payments/webhooks', nobody.token)).status).toBe(403);

      const admin = person(['customer', 'admin']);
      const dead = await call('get', '/admin/payments/webhooks?status=dead', admin.token).expect(
        200,
      );
      expect(dead.headers['cache-control']).toBe('no-store');
      expect(dead.body.items.map((i: { eventId: string }) => i.eventId)).toContain(w.eventId);
      expect(JSON.stringify(dead.body)).not.toContain('payload');
      expect((await call('get', '/admin/payments/webhooks?status=bogus', admin.token)).status).toBe(
        400,
      );

      const manager = await staff(['bookings.manage']);
      expect(
        (await call('get', '/admin/payments/webhooks?status=failed', manager.token)).status,
      ).toBe(200);
      const replay = await call(
        'post',
        `/admin/payments/webhooks/${w.eventId}/replay`,
        manager.token,
      ).expect(200);
      expect(replay.body).toMatchObject({
        before: { status: 'dead' },
        after: { status: 'pending' },
      });
      await settle();
      expect(h.repo.webhookEvents.get(w.eventId)!.processedAt).not.toBeNull();
      expect(
        h.identity.store.audit.some(
          (a) => a.action === 'payments.webhook.replay' && a.targetId === w.eventId,
        ),
      ).toBe(true);

      expect(
        (await call('post', '/admin/payments/webhooks/nope/replay', manager.token)).status,
      ).toBe(404);
      expect(
        (await call('post', '/admin/payments/webhooks/bad%20id/replay', manager.token)).status,
      ).toBe(400);
    });
  });
});

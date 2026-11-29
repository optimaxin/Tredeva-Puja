import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../src/common/crypto/pii-crypto.js';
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
import { EMAIL_SENDER, RecordingEmailSender } from '../src/modules/bookings/email/email-sender.js';
import {
  INVOICE_STORAGE,
  InMemoryInvoiceStorage,
} from '../src/modules/bookings/invoices/invoice-storage.js';
import { FakePaymentProvider } from '../src/modules/bookings/payments/fake-payment.provider.js';
import { PAYMENT_PROVIDER } from '../src/modules/bookings/payments/payment-provider.js';
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { START } from '../src/modules/bookings/testing/kit.js';
import { CATALOG_REPOSITORY } from '../src/modules/catalog/repositories/catalog.repository.js';
import {
  IMAGE_STORAGE,
  InMemoryImageStorage,
} from '../src/modules/catalog/storage/image-storage.js';
import { InMemoryCatalogRepository } from '../src/modules/catalog/testing/in-memory.js';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementService,
} from '../src/modules/library/entitlement.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { FakeSubscriptionProvider } from '../src/modules/subscriptions/provider/fake-subscription.provider.js';
import { SUBSCRIPTION_PROVIDER } from '../src/modules/subscriptions/provider/subscription-provider.js';
import { SUBSCRIPTIONS_REPOSITORY } from '../src/modules/subscriptions/repositories/subscriptions.repository.js';
import { InMemorySubscriptionsRepository } from '../src/modules/subscriptions/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';
import { type InlineQueue } from '../src/queue/inline-queue.js';
import { JOB_QUEUE } from '../src/queue/job-queue.js';
import { OutboxDrainer } from '../src/workers/outbox-drainer.js';

// Slice 8c over HTTP with production wiring (configureApp, guards, filters, idempotency, the real queue and the real worker
// handlers in-process). The gateway and the subscription provider are the in-process fakes; email and repositories are
// in-memory. Nothing here reaches Razorpay, ZeptoMail, Supabase or a database.

const API = '/api/v1';
const WEBHOOK = `${API}/webhooks/razorpay`;
const DAY = 86_400_000;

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

const time = { now: new Date(START) };
const mail = new RecordingEmailSender();

async function boot() {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const bookingsRepo = new InMemoryBookingsRepository();
  bookingsRepo.clock = () => new Date(time.now);
  const gateway = new FakePaymentProvider();
  gateway.clock = () => new Date(time.now);
  const provider = new FakeSubscriptionProvider();
  provider.clock = () => new Date(time.now);
  const subs = new InMemorySubscriptionsRepository(bookingsRepo);
  subs.now = () => new Date(time.now);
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
    .useValue(new InMemoryCatalogRepository())
    .overrideProvider(IMAGE_STORAGE)
    .useValue(new InMemoryImageStorage())
    .overrideProvider(BOOKINGS_REPOSITORY)
    .useValue(bookingsRepo)
    .overrideProvider(SUBSCRIPTIONS_REPOSITORY)
    .useValue(subs)
    .overrideProvider(SUBSCRIPTION_PROVIDER)
    .useValue(provider)
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(time.now))
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(gateway)
    .overrideProvider(EMAIL_SENDER)
    .useValue(mail)
    .overrideProvider(INVOICE_STORAGE)
    .useValue(new InMemoryInvoiceStorage())
    .overrideProvider(IDEMPOTENCY_STORE)
    .useValue(new IdempotencyStore(new MemoryKv()))
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return {
    app,
    server: app.getHttpServer(),
    verifier,
    identity,
    gateway,
    provider,
    subs,
    entitlement: moduleRef.get<EntitlementService>(ENTITLEMENT_SERVICE, { strict: false }),
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.8.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `subs-e2e-key-${++keySeq}`;

describe('Premium subscriptions (e2e over HTTP, fake gateway)', () => {
  let h: Harness;
  let seq = 0;
  let admin: { token: string; id: string };
  const idle = () => h.app.get<InlineQueue>(JOB_QUEUE).idle();
  const drain = async () => {
    for (let i = 0; i < 4; i++) {
      await h.app.get(OutboxDrainer, { strict: false }).tick();
      await idle();
    }
  };

  beforeAll(async () => {
    h = await boot();
    admin = person(['customer', 'admin']);
  });
  afterAll(async () => {
    await h.app.close();
  });
  beforeEach(() => {
    mail.sent.length = 0;
  });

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

  function person(roles: ('customer' | 'admin')[] = ['customer']) {
    const uid = `sub-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Asha Verma',
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `asha${seq}@example.com`),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `sub-staff-${++seq}`;
    const email = `${uid}@example.com`;
    h.verifier.issue(`tok-${uid}`, {
      uid,
      phoneVerified: true,
      phoneNumber: '+919876543210',
      email,
    });
    await call('post', '/auth/session', `tok-${uid}`).expect(200);
    await call('post', '/admin/staff', admin.token, { email, permissions }).expect(201);
    return { token: `tok-${uid}` };
  }

  const webhook = (event: string, payload: object, eventId = `evt_http_${++keySeq}`) => {
    const body = Buffer.from(
      JSON.stringify({ event, created_at: Math.floor(time.now.getTime() / 1000), payload }),
    );
    return request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', h.gateway.signWebhook(body))
      .set('x-razorpay-event-id', eventId)
      .send(body.toString('utf8'));
  };

  const subscribe = async (c: { token: string }, planCode = 'premium_monthly') =>
    call('post', '/subscriptions', c.token, { planCode }, { 'Idempotency-Key': key() });

  it('plans are public and empty until an admin syncs them; the sync is gated by subscriptions.manage and audited', async () => {
    const empty = await request(h.server)
      .get(`${API}/subscriptions/plans`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(empty.body).toEqual([]);
    expect(empty.headers['cache-control']).toContain('public');

    const customer = person();
    const none = await staff([]);
    const wrong = await staff(['library.manage']);
    for (const t of [customer.token, none.token, wrong.token]) {
      await call('post', '/admin/subscriptions/plans/sync', t).expect(403);
    }
    await call('post', '/admin/subscriptions/plans/sync', null).expect(401);

    const allowed = await staff(['subscriptions.manage']);
    const sync = await call('post', '/admin/subscriptions/plans/sync', allowed.token).expect(200);
    expect(sync.body.plans.map((p: { outcome: string }) => p.outcome)).toEqual([
      'created',
      'created',
    ]);
    expect(h.subs.audits.filter((a) => a.action === 'subscription_plan.sync')).toHaveLength(2);
    // Running it again creates nothing.
    const again = await call('post', '/admin/subscriptions/plans/sync', allowed.token).expect(200);
    expect(again.body.plans.map((p: { outcome: string }) => p.outcome)).toEqual([
      'already_synced',
      'already_synced',
    ]);

    const plans = await request(h.server)
      .get(`${API}/subscriptions/plans`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(plans.body).toEqual([
      expect.objectContaining({
        code: 'premium_monthly',
        period: 'monthly',
        amountPaise: 9900,
        currency: 'INR',
      }),
      expect.objectContaining({ code: 'premium_yearly', period: 'yearly', amountPaise: 79_900 }),
    ]);
    expect(JSON.stringify(plans.body)).not.toMatch(/plan_fake|razorpay/i);
    expect(
      (await call('get', '/admin/subscriptions/plans', allowed.token).expect(200)).body,
    ).toHaveLength(2);
  });

  it('checkout: auth, strict body, Idempotency-Key required and replayed, the key id and provider id come back', async () => {
    const c = person();
    await call('post', '/subscriptions', null, { planCode: 'premium_monthly' }).expect(401);
    const noKey = await call('post', '/subscriptions', c.token, {
      planCode: 'premium_monthly',
    }).expect(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    await call(
      'post',
      '/subscriptions',
      c.token,
      { planCode: 'premium_monthly', extra: 1 },
      { 'Idempotency-Key': key() },
    ).expect(400);
    await call(
      'post',
      '/subscriptions',
      c.token,
      { planCode: 'NOT A CODE' },
      { 'Idempotency-Key': key() },
    ).expect(400);
    const unknown = await call(
      'post',
      '/subscriptions',
      c.token,
      { planCode: 'premium_lifetime' },
      { 'Idempotency-Key': key() },
    ).expect(409);
    expect(unknown.body.error.code).toBe('PLAN_NOT_AVAILABLE');

    const k = key();
    const res = await call(
      'post',
      '/subscriptions',
      c.token,
      { planCode: 'premium_yearly' },
      { 'Idempotency-Key': k },
    ).expect(200);
    expect(res.body).toEqual({
      subscriptionId: expect.any(String),
      providerSubscriptionId: expect.stringMatching(/^sub_fake_/),
      keyId: 'rzp_fake_dev_key',
    });
    const replay = await call(
      'post',
      '/subscriptions',
      c.token,
      { planCode: 'premium_yearly' },
      { 'Idempotency-Key': k },
    ).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(res.body);

    const me = await call('get', '/subscriptions/me', c.token).expect(200);
    expect(me.headers['cache-control']).toContain('no-store');
    expect(me.body).toMatchObject({
      premium: false,
      source: null,
      subscription: {
        id: res.body.subscriptionId,
        planCode: 'premium_yearly',
        status: 'created',
        amountPaise: 79_900,
      },
    });
    expect(JSON.stringify(me.body)).not.toContain('sub_fake');
  });

  it('a signed subscription webhook makes the user premium (once, redelivery is a no-op); the receipt says "not a tax invoice"', async () => {
    const c = person();
    const started = (await subscribe(c)).body as {
      subscriptionId: string;
      providerSubscriptionId: string;
    };
    const first = h.provider.simulateFirstCharge(started.providerSubscriptionId);
    const entity = () => ({
      subscription: { entity: h.provider.webhookEntity(started.providerSubscriptionId) },
    });

    // Nothing is premium until a VERIFIED event says so; a forged one changes nothing.
    await request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set('x-razorpay-signature', 'forged')
      .send(JSON.stringify({ event: 'subscription.charged', payload: entity() }))
      .expect(400);
    await idle();
    expect((await call('get', '/subscriptions/me', c.token)).body.premium).toBe(false);

    const evt = `evt_charged_${++keySeq}`;
    const payload = { ...entity(), payment: { entity: h.provider.paymentEntity(first.payment) } };
    await webhook('subscription.charged', payload, evt).expect(200);
    const dup = await webhook('subscription.charged', payload, evt).expect(200);
    expect(dup.body.status).toBe('duplicate');
    await webhook('subscription.activated', payload).expect(200); // same first payment, another event
    await idle();
    await drain();

    const me = await call('get', '/subscriptions/me', c.token).expect(200);
    expect(me.body).toMatchObject({
      premium: true,
      source: 'subscription',
      subscription: { status: 'active', paidCount: 1 },
    });
    expect(me.body.currentPeriodEnd).toBe(
      new Date(time.now.getTime() + 30 * DAY).toISOString().replace(/\.\d+Z$/, '.000Z'),
    );
    expect(await h.entitlement.hasPremium(c.id)).toBe(true);

    const charges = await call('get', '/subscriptions/me/charges', c.token).expect(200);
    expect(charges.body.items).toEqual([
      expect.objectContaining({ amountPaise: 9900, status: 'captured', documentKind: 'receipt' }),
    ]);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.text).toContain('payment receipt, not a tax invoice');
    expect(mail.sent[0]!.attachments ?? []).toHaveLength(0);
    // Somebody else sees nothing.
    expect((await call('get', '/subscriptions/me/charges', person().token)).body.items).toEqual([]);
    expect(await h.entitlement.hasPremium(person().id)).toBe(false);
  });

  it('verify is a hint: bad signature 400, owner only 404, good signature reads the gateway', async () => {
    const c = person();
    const started = (await subscribe(c)).body as {
      subscriptionId: string;
      providerSubscriptionId: string;
    };
    const first = h.provider.simulateFirstCharge(started.providerSubscriptionId);
    const body = { razorpayPaymentId: first.payment.paymentId, razorpaySignature: first.signature };
    await call(
      'post',
      `/subscriptions/${started.subscriptionId}/verify`,
      person().token,
      body,
    ).expect(404);
    await call('post', `/subscriptions/${started.subscriptionId}/verify`, c.token, {
      ...body,
      razorpaySignature: 'forged',
    }).expect(400);
    await call('post', `/subscriptions/${started.subscriptionId}/verify`, c.token, {
      ...body,
      extra: 1,
    }).expect(400);
    await call('post', '/subscriptions/not-a-uuid/verify', c.token, body).expect(400);
    const ok = await call(
      'post',
      `/subscriptions/${started.subscriptionId}/verify`,
      c.token,
      body,
    ).expect(200);
    expect(ok.body).toMatchObject({ status: 'active' });
    expect((await call('get', '/subscriptions/me', c.token)).body.premium).toBe(true);
  });

  it('cancel: owner only (404), idempotent, strict body, paid period honoured; second subscription refused while one is open', async () => {
    const c = person();
    const started = (await subscribe(c)).body as {
      subscriptionId: string;
      providerSubscriptionId: string;
    };
    h.provider.simulateFirstCharge(started.providerSubscriptionId);
    await call('post', `/subscriptions/${started.subscriptionId}/verify`, c.token, {
      razorpayPaymentId: 'pay_x',
      razorpaySignature: 'f'.repeat(64),
    }).expect(400);
    // The gateway state arrives by webhook.
    await webhook('subscription.charged', {
      subscription: { entity: h.provider.webhookEntity(started.providerSubscriptionId) },
    }).expect(200);
    await idle();

    const exists = await subscribe(c, 'premium_yearly');
    expect(exists.status).toBe(409);
    expect(exists.body.error.code).toBe('SUBSCRIPTION_EXISTS');

    await call(
      'post',
      `/subscriptions/${started.subscriptionId}/cancel`,
      person().token,
      {},
    ).expect(404);
    await call('post', `/subscriptions/${started.subscriptionId}/cancel`, c.token, {
      atCycleEnd: 'yes',
    }).expect(400);
    await call('post', '/subscriptions/not-a-uuid/cancel', c.token, {}).expect(400);
    await call('post', `/subscriptions/${started.subscriptionId}/cancel`, null, {}).expect(401);
    const cancelled = await call(
      'post',
      `/subscriptions/${started.subscriptionId}/cancel`,
      c.token,
      {},
    ).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'active', cancelAtCycleEnd: true });
    await call('post', `/subscriptions/${started.subscriptionId}/cancel`, c.token, {}).expect(200);
    expect(
      h.provider.cancelRequests.filter((r) => r.subscriptionId === started.providerSubscriptionId),
    ).toHaveLength(1);

    h.provider.simulateCycleEnd(started.providerSubscriptionId);
    await webhook('subscription.cancelled', {
      subscription: { entity: h.provider.webhookEntity(started.providerSubscriptionId) },
    }).expect(200);
    await idle();
    const me = await call('get', '/subscriptions/me', c.token).expect(200);
    expect(me.body).toMatchObject({ premium: true, subscription: { status: 'cancelled' } });
  });

  it('admin: list, filters, detail and cancel are gated by subscriptions.manage and audited', async () => {
    const c = person();
    const started = (await subscribe(c)).body as {
      subscriptionId: string;
      providerSubscriptionId: string;
    };
    const first = h.provider.simulateFirstCharge(started.providerSubscriptionId);
    await webhook('subscription.charged', {
      subscription: { entity: h.provider.webhookEntity(started.providerSubscriptionId) },
      payment: { entity: h.provider.paymentEntity(first.payment) },
    }).expect(200);
    await idle();

    const allowed = await staff(['subscriptions.manage']);
    const denied = await staff(['library.manage']);
    for (const path of [
      '/admin/subscriptions',
      `/admin/subscriptions/${started.subscriptionId}`,
      '/admin/premium-grants',
    ]) {
      await call('get', path, c.token).expect(403);
      await call('get', path, denied.token).expect(403);
    }
    const list = await call(
      'get',
      `/admin/subscriptions?status=active&userId=${c.id}`,
      allowed.token,
    ).expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        id: started.subscriptionId,
        userId: c.id,
        status: 'active',
        planCode: 'premium_monthly',
      }),
    ]);
    await call('get', '/admin/subscriptions?status=bogus', allowed.token).expect(400);
    await call('get', '/admin/subscriptions?limit=0', allowed.token).expect(400);
    await call('get', '/admin/subscriptions/not-a-uuid', allowed.token).expect(400);
    await call(
      'get',
      '/admin/subscriptions/00000000-0000-4000-8000-0000000000aa',
      allowed.token,
    ).expect(404);
    const detail = await call(
      'get',
      `/admin/subscriptions/${started.subscriptionId}`,
      allowed.token,
    ).expect(200);
    expect(detail.body.charges).toHaveLength(1);
    expect(detail.body.entitlement.premium).toBe(true);
    expect(JSON.stringify(detail.body)).not.toMatch(/@example\.com|\+91/);

    const before = h.subs.audits.length;
    await call('post', `/admin/subscriptions/${started.subscriptionId}/cancel`, c.token, {}).expect(
      403,
    );
    const cancel = await call(
      'post',
      `/admin/subscriptions/${started.subscriptionId}/cancel`,
      allowed.token,
      {
        atCycleEnd: false,
        reason: 'support request',
      },
    ).expect(200);
    expect(cancel.body.subscription.status).toBe('cancelled');
    const audits = h.subs.audits.slice(before);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'subscription.cancel',
      targetId: started.subscriptionId,
    });
  });

  it('premium grants: create (audited), list, entitlement, revoke (204), validation', async () => {
    const allowed = await staff(['subscriptions.manage']);
    const c = person();
    const until = new Date(time.now.getTime() + 30 * DAY).toISOString();
    await call('post', '/admin/premium-grants', c.token, {
      userId: c.id,
      until,
      reason: 'press',
    }).expect(403);
    await call('post', '/admin/premium-grants', allowed.token, {
      userId: c.id,
      until: 'tomorrow',
      reason: 'press',
    }).expect(400);
    await call('post', '/admin/premium-grants', allowed.token, {
      userId: c.id,
      until,
      reason: 'x',
    }).expect(400);
    await call('post', '/admin/premium-grants', allowed.token, {
      userId: c.id,
      until,
      reason: 'press',
      extra: 1,
    }).expect(400);
    await call('post', '/admin/premium-grants', allowed.token, {
      userId: c.id,
      until: new Date(time.now.getTime() - DAY).toISOString(),
      reason: 'press',
    }).expect(400);
    const missing = await call('post', '/admin/premium-grants', allowed.token, {
      userId: '00000000-0000-4000-8000-0000000000bb',
      until,
      reason: 'press',
    }).expect(404);
    expect(missing.body.error.code).toBe('USER_NOT_FOUND');

    const before = h.subs.audits.length;
    const grant = await call('post', '/admin/premium-grants', allowed.token, {
      userId: c.id,
      until,
      reason: 'press partner',
    }).expect(201);
    expect(grant.body).toMatchObject({ userId: c.id, reason: 'press partner', revokedAt: null });
    expect(h.subs.audits.slice(before).map((a) => a.action)).toEqual(['premium_grant.create']);
    expect(await h.entitlement.hasPremium(c.id)).toBe(true);
    const me = await call('get', '/subscriptions/me', c.token).expect(200);
    expect(me.body).toMatchObject({ premium: true, source: 'grant', subscription: null });
    expect(
      (await call('get', `/admin/premium-grants?userId=${c.id}`, allowed.token).expect(200)).body
        .items,
    ).toHaveLength(1);

    await call('delete', `/admin/premium-grants/${grant.body.id}`, c.token).expect(403);
    await call('delete', '/admin/premium-grants/not-a-uuid', allowed.token).expect(400);
    await call('delete', `/admin/premium-grants/${grant.body.id}`, allowed.token).expect(204);
    await call('delete', `/admin/premium-grants/${grant.body.id}`, allowed.token).expect(204);
    await call(
      'delete',
      '/admin/premium-grants/00000000-0000-4000-8000-0000000000cc',
      allowed.token,
    ).expect(404);
    expect(await h.entitlement.hasPremium(c.id)).toBe(false);
    expect(h.subs.audits.map((a) => a.action)).toContain('premium_grant.revoke');
  });

  it('the dev simulator drives checkout -> active -> renewal and is closed to other users', async () => {
    const c = person();
    const started = (await subscribe(c)).body as { subscriptionId: string };
    await call('post', '/subscriptions/fake/simulate', person().token, {
      subscriptionId: started.subscriptionId,
      event: 'activate',
    }).expect(404);
    await call('post', '/subscriptions/fake/simulate', c.token, {
      subscriptionId: started.subscriptionId,
      event: 'nope',
    }).expect(400);
    await call('post', '/subscriptions/fake/simulate', c.token, {
      subscriptionId: started.subscriptionId,
      event: 'activate',
    }).expect(200);
    expect((await call('get', '/subscriptions/me', c.token)).body.premium).toBe(true);
    await call('post', '/subscriptions/fake/simulate', c.token, {
      subscriptionId: started.subscriptionId,
      event: 'renew',
    }).expect(200);
    const charges = await call('get', '/subscriptions/me/charges', c.token).expect(200);
    expect(charges.body.items).toHaveLength(2);
  });
});

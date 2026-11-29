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
import { CHADAWA_REPOSITORY } from '../src/modules/chadawa/repositories/chadawa.repository.js';
import { TEMPLE_PUJAS_REPOSITORY } from '../src/modules/temple-pujas/repositories/temple-pujas.repository.js';
import { InMemoryTemplePujasRepository } from '../src/modules/temple-pujas/testing/in-memory.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { SETTLEMENTS_REPOSITORY } from '../src/modules/settlements/repositories/settlements.repository.js';
import { InMemorySettlementsRepository } from '../src/modules/settlements/testing/in-memory.js';
import { InMemoryChadawaRepository } from '../src/modules/chadawa/testing/in-memory.js';
import { TEST_CONFIG } from '../src/modules/chadawa/testing/kit.js';
import { InMemoryFileStorage } from '../src/modules/pandits/storage/in-memory-file-storage.js';
import { PRIVATE_FILE_STORAGE } from '../src/modules/pandits/storage/private-file-storage.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { FakeRouteProvider } from '../src/modules/temples/route/fake-route.provider.js';
import { ROUTE_PROVIDER } from '../src/modules/temples/route/route-provider.js';
import { TEMPLES_REPOSITORY } from '../src/modules/temples/repositories/temples.repository.js';
import { InMemoryTemplesRepository } from '../src/modules/temples/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';
import { type InlineQueue } from '../src/queue/inline-queue.js';
import { JOB_QUEUE } from '../src/queue/job-queue.js';
import { OutboxDrainer } from '../src/workers/outbox-drainer.js';

// Slice 7b over HTTP with production wiring (configureApp, guards, filters, idempotency, the real queue and the real worker
// handlers in-process). The gateway and Route are the in-process fakes; email, storage and repositories are in-memory.
// Nothing here reaches Razorpay, ZeptoMail, Supabase or a database.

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

const time = { now: new Date(START) };
const mail = new RecordingEmailSender();
const YT = 'https://youtu.be/dQw4w9WgXcQ';
const EMBED = 'https://www.youtube.com/embed/dQw4w9WgXcQ';
const MINUTE = 60_000;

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
  const route = new FakeRouteProvider(gateway);
  const temples = new InMemoryTemplesRepository();
  temples.now = () => new Date(time.now);
  const chadawa = new InMemoryChadawaRepository(bookingsRepo);
  chadawa.now = () => new Date(time.now);
  chadawa.seedConfig(TEST_CONFIG);
  const pujas = new InMemoryTemplePujasRepository(bookingsRepo);
  pujas.now = () => new Date(time.now);
  const settlements = new InMemorySettlementsRepository(chadawa, pujas);
  const notifications = new InMemoryNotificationsRepository(identity.store);
  const catalog = new InMemoryCatalogRepository();
  const pujaType = catalog.seedPuja({
    slug: 'rudrabhishek',
    nameEn: 'Rudrabhishek',
    nameHi: 'रुद्राभिषेक',
  });
  const files = new InMemoryFileStorage();
  const invoiceStorage = new InMemoryInvoiceStorage();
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
    .useValue(bookingsRepo)
    .overrideProvider(TEMPLES_REPOSITORY)
    .useValue(temples)
    .overrideProvider(CHADAWA_REPOSITORY)
    .useValue(chadawa)
    .overrideProvider(TEMPLE_PUJAS_REPOSITORY)
    .useValue(pujas)
    .overrideProvider(NOTIFICATIONS_REPOSITORY)
    .useValue(notifications)
    .overrideProvider(SETTLEMENTS_REPOSITORY)
    .useValue(settlements)
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(time.now))
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(gateway)
    .overrideProvider(ROUTE_PROVIDER)
    .useValue(route)
    .overrideProvider(EMAIL_SENDER)
    .useValue(mail)
    .overrideProvider(INVOICE_STORAGE)
    .useValue(invoiceStorage)
    .overrideProvider(PRIVATE_FILE_STORAGE)
    .useValue(files)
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
    route,
    temples,
    chadawa,
    pujas,
    notifications,
    settlements,
    pujaType,
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.8.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `temple-puja-e2e-key-${++keySeq}`;

describe('Temple pujas, bookings and settlements (e2e over HTTP, fake gateway and Route)', () => {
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
  /** The transfer-sync job is scheduled a minute after the capture: move the clock past it, then run what is due. */
  const settle = async () => {
    time.now = new Date(time.now.getTime() + 2 * MINUTE);
    await drain();
  };

  beforeAll(async () => {
    h = await boot();
    admin = person(['customer', 'admin']);
  });
  afterAll(async () => {
    await h.app.close();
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
  const withKey = () => ({ 'Idempotency-Key': key() });

  function person(roles: ('customer' | 'admin')[] = ['customer']) {
    const uid = `tp-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Asha Verma',
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `asha${seq}@example.com`),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `tp-staff-${++seq}`;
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

  /** A temple that can take money, then its puja and slot created through the ADMIN API (the frontend's request bodies). */
  async function pujaWithSlot(over: { commissionBps?: number; streamUrl?: string | null } = {}) {
    const temple = h.temples.seedBookable({ commissionBps: over.commissionBps ?? 1000 });
    const puja = await call('post', `/admin/temples/${temple.id}/pujas`, admin.token, {
      pujaTypeId: h.pujaType.id,
      pricePaise: 110_000,
      viewingModes: ['live', 'in_person', 'recording'],
      capacity: 25,
      description: 'Rudrabhishek',
      isActive: true,
    }).expect(201);
    const startsAt = new Date(time.now.getTime() + 2 * 86_400_000);
    const slot = await call('post', `/admin/temple-pujas/${puja.body.id}/slots`, admin.token, {
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * 3_600_000).toISOString(),
      capacity: 25,
      streamUrl: over.streamUrl === undefined ? YT : over.streamUrl,
      recordingUrl: null,
      status: 'open',
    }).expect(201);
    return {
      temple,
      puja: puja.body as { id: string },
      slot: slot.body as { id: string; startsAt: string },
    };
  }

  const webhook = (event: string, payload: object) => {
    const body = Buffer.from(JSON.stringify({ event, created_at: 1, payload }));
    return request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', h.gateway.signWebhook(body))
      .set('x-razorpay-event-id', `evt_http_${++keySeq}`)
      .send(body.toString('utf8'));
  };

  it('admin API: the frontend request bodies work and answer the frontend shapes; the stream link is stored normalised; bad links are 422', async () => {
    const { temple, puja, slot } = await pujaWithSlot();
    const list = await call('get', `/admin/temples/${temple.id}/pujas`, admin.token).expect(200);
    expect(list.body.items).toEqual([
      {
        id: puja.id,
        pujaTypeId: h.pujaType.id,
        name: 'Rudrabhishek',
        nameHi: 'रुद्राभिषेक',
        description: 'Rudrabhishek',
        descriptionHi: null,
        pricePaise: 110_000,
        viewingModes: ['live', 'in_person', 'recording'],
        capacity: 25,
        isActive: true,
      },
    ]);
    const slots = await call('get', `/admin/temple-pujas/${puja.id}/slots`, admin.token).expect(
      200,
    );
    expect(slots.body.items).toEqual([
      {
        id: slot.id,
        startsAt: slot.startsAt,
        endsAt: expect.any(String),
        capacity: 25,
        booked: 0,
        streamUrl: EMBED,
        recordingUrl: null,
        status: 'open',
      },
    ]);
    const bad = await call(
      'patch',
      `/admin/temple-pujas/${puja.id}/slots/${slot.id}`,
      admin.token,
      {
        streamUrl: 'https://evil.example/embed/dQw4w9WgXcQ',
      },
    ).expect(422);
    expect(bad.body.error.code).toBe('STREAM_URL_REJECTED');
    const rec = await call(
      'patch',
      `/admin/temple-pujas/${puja.id}/slots/${slot.id}`,
      admin.token,
      {
        recordingUrl: 'https://youtu.be/aBcDeFgHiJk?si=1',
        status: 'closed',
      },
    ).expect(200);
    expect(rec.body).toMatchObject({
      recordingUrl: 'https://www.youtube.com/watch?v=aBcDeFgHiJk',
      status: 'closed',
    });
    await call('patch', `/admin/temple-pujas/${puja.id}/slots/${slot.id}`, admin.token, {
      status: 'open',
      extra: 1,
    }).expect(400);
    await call('patch', `/admin/temple-pujas/${puja.id}/slots/${slot.id}`, admin.token, {
      status: 'cancelled',
    }).expect(400);
    await call('get', `/admin/temple-pujas/not-a-uuid/slots`, admin.token).expect(400);
    // duplicate puja, the other temple's path
    await call('post', `/admin/temples/${temple.id}/pujas`, admin.token, {
      pujaTypeId: h.pujaType.id,
      pricePaise: 100,
      viewingModes: ['live'],
      capacity: 1,
    }).expect(409);
    const otherTemple = h.temples.seedBookable();
    await call('patch', `/admin/temples/${otherTemple.id}/pujas/${puja.id}`, admin.token, {
      capacity: 3,
    }).expect(404);
    await call('delete', `/admin/temples/${temple.id}/pujas/${puja.id}`, admin.token).expect(409);
    await call('delete', `/admin/temple-pujas/${puja.id}/slots/${slot.id}`, admin.token).expect(
      204,
    );
    await call('delete', `/admin/temples/${temple.id}/pujas/${puja.id}`, admin.token).expect(204);
    // every write was audited
    const actions = h.pujas.audits.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'temple_puja.create',
        'temple_puja_slot.create',
        'temple_puja_slot.update',
        'temple_puja_slot.delete',
        'temple_puja.delete',
      ]),
    );
  });

  it('admin API needs temples.manage; customers and unauthenticated callers are turned away', async () => {
    const { temple, puja, slot } = await pujaWithSlot();
    const c = person();
    const noPerm = await staff(['pandits.view']);
    for (const [method, path, body] of [
      ['get', `/admin/temples/${temple.id}/pujas`, undefined],
      [
        'post',
        `/admin/temples/${temple.id}/pujas`,
        { pujaTypeId: h.pujaType.id, pricePaise: 100, viewingModes: ['live'], capacity: 1 },
      ],
      ['get', `/admin/temple-pujas/${puja.id}/slots`, undefined],
      ['patch', `/admin/temple-pujas/${puja.id}/slots/${slot.id}`, { capacity: 3 }],
      ['get', '/admin/temple-bookings', undefined],
    ] as const) {
      await call(method, path, c.token, body).expect(403);
      await call(method, path, noPerm.token, body).expect(403);
      await call(method, path, null, body).expect(401);
    }
    const allowed = await staff(['temples.manage']);
    await call('get', `/admin/temples/${temple.id}/pujas`, allowed.token).expect(200);
  });

  it('public listing: cacheable, no stream or recording link anywhere, no private fields; hidden temples are 404', async () => {
    const { temple, puja, slot } = await pujaWithSlot();
    const pujas = await request(h.server)
      .get(`${API}/temples/${temple.slug}/pujas`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(pujas.headers['cache-control']).toContain('public');
    expect(pujas.body.items).toEqual([
      expect.objectContaining({
        id: puja.id,
        name: 'Rudrabhishek',
        pricePaise: 110_000,
        capacity: 25,
      }),
    ]);
    const slots = await request(h.server)
      .get(`${API}/temple-pujas/${puja.id}/slots`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(slots.headers['cache-control']).toContain('public');
    expect(slots.body.items).toEqual([
      {
        id: slot.id,
        startsAt: slot.startsAt,
        endsAt: expect.any(String),
        capacity: 25,
        seatsLeft: 25,
        status: 'open',
      },
    ]);
    expect(JSON.stringify([pujas.body, slots.body])).not.toMatch(
      /youtu|streamUrl|recordingUrl|commission|acc_|bank/i,
    );
    const from = new Date(time.now.getTime() + 86_400_000).toISOString().slice(0, 10);
    await request(h.server)
      .get(`${API}/temple-pujas/${puja.id}/slots?from=${from}&to=${from}`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    await request(h.server)
      .get(`${API}/temple-pujas/${puja.id}/slots?from=garbage`)
      .set('X-Forwarded-For', freshIp())
      .expect(400);
    await request(h.server)
      .get(`${API}/temple-pujas/${puja.id}/slots?x=1`)
      .set('X-Forwarded-For', freshIp())
      .expect(400);
    await request(h.server)
      .get(`${API}/temple-pujas/not-a-uuid/slots`)
      .set('X-Forwarded-For', freshIp())
      .expect(400);
    h.temples.temples.get(temple.id)!.status = 'suspended';
    await request(h.server)
      .get(`${API}/temples/${temple.slug}/pujas`)
      .set('X-Forwarded-For', freshIp())
      .expect(404);
    await request(h.server)
      .get(`${API}/temple-pujas/${puja.id}/slots`)
      .set('X-Forwarded-For', freshIp())
      .expect(404);
  });

  it('a devotee books: Idempotency-Key required and replayed, pay, dev-fake capture, webhook no-op, the stream link only inside the window', async () => {
    const { temple, slot } = await pujaWithSlot({ commissionBps: 1250 });
    const c = person();
    const stranger = person();
    await call('post', `/temple-pujas/slots/${slot.id}/book`, null, { viewingMode: 'live' }).expect(
      401,
    );
    const noKey = await call('post', `/temple-pujas/slots/${slot.id}/book`, c.token, {
      viewingMode: 'live',
    }).expect(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'teleport' },
      withKey(),
    ).expect(400);
    await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'live', extra: 1 },
      withKey(),
    ).expect(400);
    await call(
      'post',
      `/temple-pujas/slots/not-a-uuid/book`,
      c.token,
      { viewingMode: 'live' },
      withKey(),
    ).expect(400);

    const bookKey = key();
    const booked = await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'live', sankalpNames: ['Asha', 'Ravi'] },
      { 'Idempotency-Key': bookKey },
    ).expect(200);
    expect(booked.body).toEqual({
      id: expect.any(String),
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
      puja: { id: expect.any(String), name: 'Rudrabhishek', nameHi: 'रुद्राभिषेक' },
      slot: { id: slot.id, startsAt: slot.startsAt, endsAt: expect.any(String) },
      pricePaise: 110_000,
      sankalpNames: 'Asha, Ravi',
      holdExpiresAt: new Date(time.now.getTime() + 15 * MINUTE).toISOString(),
      streamUrl: null,
      recordingUrl: null,
      createdAt: expect.any(String),
    });
    const replay = await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'live', sankalpNames: ['Asha', 'Ravi'] },
      { 'Idempotency-Key': bookKey },
    ).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(booked.body.id);
    const id = booked.body.id as string;
    expect(h.pujas.slots.get(slot.id)!.booked).toBe(1);

    await call('post', `/temple-bookings/${id}/pay`, c.token).expect(400); // Idempotency-Key required
    await call('post', `/temple-bookings/${id}/pay`, stranger.token, undefined, withKey()).expect(
      404,
    );
    const payKey = key();
    const order = await call('post', `/temple-bookings/${id}/pay`, c.token, undefined, {
      'Idempotency-Key': payKey,
    }).expect(200);
    expect(order.body).toMatchObject({
      amountPaise: 110_000,
      currency: 'INR',
      keyId: 'rzp_fake_dev_key',
      reference: booked.body.reference,
    });
    expect(order.body.prefill).toEqual({
      name: 'Asha Verma',
      email: expect.any(String),
      contact: null,
    });
    const req = h.gateway.orderRequests.at(-1)!;
    expect(req.amountPaise).toBe(110_000);
    expect(req.transfers).toHaveLength(1);
    expect(req.transfers[0]!.amountPaise).toBe(96_250);

    // the dev-fake flow the frontend uses: POST /payments/fake/capture { orderId } for a TEMPLE order
    await call('post', '/payments/fake/capture', stranger.token, {
      orderId: order.body.orderId,
    }).expect(404);
    const fake = await call('post', '/payments/fake/capture', c.token, {
      orderId: order.body.orderId,
    }).expect(200);
    expect(fake.body).toMatchObject({
      owner: 'temple_puja',
      outcome: 'captured',
      reference: booked.body.reference,
    });
    await call('post', '/payments/fake/capture', c.token, { orderId: 'order_unknown' }).expect(404);
    const mine = await call('get', `/me/temple-bookings/${id}`, c.token).expect(200);
    expect(mine.body).toMatchObject({ status: 'confirmed', holdExpiresAt: null, streamUrl: null });

    // the signed webhook for the same payment is a no-op; a forged one is refused
    const payment = { paymentId: h.pujas.bookings.get(id)!.providerPaymentId! };
    await webhook('payment.captured', {
      payment: {
        entity: {
          id: payment.paymentId,
          order_id: order.body.orderId,
          status: 'captured',
          amount: 110_000,
        },
      },
    }).expect(200);
    await request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set('x-razorpay-signature', 'forged')
      .send('{"event":"payment.captured"}')
      .expect(400);
    await idle();
    await settle();
    expect(h.pujas.bookings.get(id)).toMatchObject({
      status: 'confirmed',
      transferStatus: 'processed',
    });
    expect(mail.sent.some((m) => m.subject.includes('Temple puja booking confirmed'))).toBe(true);
    expect(h.notifications.notifications.map((n) => n.template)).toContain(
      'temple_booking_confirmed',
    );
    // the paid booking cannot be paid again
    await call('post', `/temple-bookings/${id}/pay`, c.token, undefined, withKey()).expect(409);

    // the stream link: only the booker, only inside the window
    const startsMs = new Date(slot.startsAt).getTime();
    time.now = new Date(startsMs - 40 * MINUTE);
    expect(
      (await call('get', `/me/temple-bookings/${id}`, c.token).expect(200)).body.streamUrl,
    ).toBeNull();
    time.now = new Date(startsMs - 20 * MINUTE);
    const live = await call('get', `/me/temple-bookings/${id}`, c.token).expect(200);
    expect(live.body.streamUrl).toBe(EMBED);
    expect(live.headers['cache-control']).toContain('no-store');
    await call('get', `/me/temple-bookings/${id}`, stranger.token).expect(404);
    const list = await call('get', '/me/temple-bookings', c.token).expect(200);
    expect(list.body.items[0]).toMatchObject({ id, streamUrl: EMBED });
    expect(list.body.nextCursor).toBeNull();
    expect(
      (await call('get', '/me/temple-bookings', stranger.token).expect(200)).body.items,
    ).toEqual([]);
    await call('get', '/me/temple-bookings?limit=0', c.token).expect(400);
    // and never in the public listing at the very same moment
    const pub = await request(h.server)
      .get(`${API}/temple-pujas/${(await h.pujas.findSlot(slot.id))!.templePujaId}/slots`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(JSON.stringify(pub.body)).not.toMatch(/youtu|stream/i);
    time.now = new Date(START);
  });

  it('the browser callback path: verify with a bad and a good signature; a non-bookable temple is refused with the standard envelope', async () => {
    const { temple, slot } = await pujaWithSlot();
    const c = person();
    const held = await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'in_person' },
      withKey(),
    ).expect(200);
    const order = await call(
      'post',
      `/temple-bookings/${held.body.id}/pay`,
      c.token,
      undefined,
      withKey(),
    ).expect(200);
    const { payment, signature } = h.gateway.simulateCapture(order.body.orderId);
    const body = {
      bookingId: held.body.id,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: 'forged',
    };
    await call('post', '/temple-bookings/verify', c.token, body).expect(400);
    const ok = await call('post', '/temple-bookings/verify', c.token, {
      ...body,
      razorpaySignature: signature,
    }).expect(200);
    expect(ok.body).toMatchObject({ status: 'confirmed', viewingMode: 'in_person' });
    await call('post', '/temple-bookings/verify', c.token, {
      ...body,
      razorpaySignature: signature,
      extra: 1,
    }).expect(400);
    // another temple that was suspended: booking is refused
    const other = await pujaWithSlot();
    h.temples.temples.get(other.temple.id)!.status = 'suspended';
    const refused = await call(
      'post',
      `/temple-pujas/slots/${other.slot.id}/book`,
      c.token,
      { viewingMode: 'live' },
      withKey(),
    ).expect(409);
    expect(refused.body.error.code).toBe('TEMPLE_NOT_BOOKABLE');
    void temple;
  });

  it('a full slot answers 409 SLOT_FULL, and 25 seats are never exceeded', async () => {
    const { puja, slot } = await pujaWithSlot();
    await call('patch', `/admin/temple-pujas/${puja.id}/slots/${slot.id}`, admin.token, {
      capacity: 2,
    }).expect(200);
    const people = [person(), person(), person()];
    const results = await Promise.all(
      people.map((p) =>
        call(
          'post',
          `/temple-pujas/slots/${slot.id}/book`,
          p.token,
          { viewingMode: 'in_person' },
          withKey(),
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('SLOT_FULL');
    expect(h.pujas.slots.get(slot.id)!.booked).toBe(2);
    await call('patch', `/admin/temple-pujas/${puja.id}/slots/${slot.id}`, admin.token, {
      capacity: 1,
    }).expect(409);
    const pub = await request(h.server)
      .get(`${API}/temple-pujas/${puja.id}/slots`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(pub.body.items[0]).toMatchObject({ seatsLeft: 0, status: 'full' });
  });

  it('admin: list, refund with the transfer reversed first (Idempotency honoured), cancel an unpaid hold', async () => {
    const { slot } = await pujaWithSlot();
    const c = person();
    const held = await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'live' },
      withKey(),
    ).expect(200);
    await call('post', `/admin/temple-bookings/${held.body.id}/refund`, admin.token, {
      reason: 'x',
    }).expect(409);
    const order = await call(
      'post',
      `/temple-bookings/${held.body.id}/pay`,
      c.token,
      undefined,
      withKey(),
    ).expect(200);
    await call('post', '/payments/fake/capture', c.token, { orderId: order.body.orderId }).expect(
      200,
    );
    await settle();
    const list = await call('get', '/admin/temple-bookings?status=confirmed', admin.token).expect(
      200,
    );
    const row = (list.body.items as { id: string }[]).find((i) => i.id === held.body.id)!;
    expect(row).toMatchObject({
      status: 'confirmed',
      commissionPaise: 11_000,
      transfer: { amountPaise: 99_000, status: 'processed' },
      userId: c.id,
    });
    expect(row).not.toHaveProperty('streamUrl');
    await call('get', `/admin/temple-bookings/${held.body.id}`, admin.token).expect(200);
    await call('get', '/admin/temple-bookings/nope', admin.token).expect(400);
    await call('post', `/admin/temple-bookings/${held.body.id}/refund`, admin.token, {}).expect(
      400,
    );
    const callsBefore = h.route.reversals.length;
    const refund = await call(
      'post',
      `/admin/temple-bookings/${held.body.id}/refund`,
      admin.token,
      { reason: 'puja cancelled' },
      withKey(),
    ).expect(200);
    expect(refund.body).toMatchObject({
      status: 'refunded',
      transfer: { status: 'reversed', reversedPaise: 99_000 },
      refund: { refundedPaise: 110_000, reason: 'puja cancelled' },
    });
    expect(h.route.reversals.length).toBe(callsBefore + 1);
    // an unpaid hold: cancel releases the seat
    const d = person();
    const hold = await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      d.token,
      { viewingMode: 'live' },
      withKey(),
    ).expect(200);
    const before = h.pujas.slots.get(slot.id)!.booked;
    const cancelled = await call(
      'post',
      `/admin/temple-bookings/${hold.body.id}/cancel`,
      admin.token,
      { reason: 'duplicate' },
    ).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'duplicate' });
    expect(h.pujas.slots.get(slot.id)!.booked).toBe(before - 1);
    expect(h.pujas.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'temple_booking.refund',
        'temple_booking.refund.reversal',
        'temple_booking.cancel',
      ]),
    );
  });

  it('the dev-fake capture also works for a chadawa order (the same route the frontend calls)', async () => {
    const temple = h.temples.seedBookable();
    const offering = await call('post', `/admin/temples/${temple.id}/offerings`, admin.token, {
      slug: 'prasad',
      name: 'Prasad',
      amountPaise: 50_100,
    }).expect(201);
    const c = person();
    const quote = await call('post', '/chadawa/quotes', c.token, {
      templeId: temple.id,
      offeringId: offering.body.id,
    }).expect(200);
    const order = await call(
      'post',
      `/chadawa/quotes/${quote.body.quoteId}/pay`,
      c.token,
      undefined,
      withKey(),
    ).expect(200);
    await call('post', '/payments/fake/capture', person().token, {
      orderId: order.body.orderId,
    }).expect(404);
    const fake = await call('post', '/payments/fake/capture', c.token, {
      orderId: order.body.orderId,
    }).expect(200);
    expect(fake.body).toMatchObject({ owner: 'chadawa', outcome: 'captured' });
    const mine = await call('get', '/me/offerings', c.token).expect(200);
    expect(mine.body.items[0]).toMatchObject({ reference: order.body.reference, status: 'paid' });
  });

  it('settlements: temples.settlement only; totals, GST, drift; CSV with the right headers, audited; range rules; lookup for any temple permission', async () => {
    const { temple, slot } = await pujaWithSlot({ commissionBps: 1000 });
    const c = person();
    const held = await call(
      'post',
      `/temple-pujas/slots/${slot.id}/book`,
      c.token,
      { viewingMode: 'live' },
      withKey(),
    ).expect(200);
    const order = await call(
      'post',
      `/temple-bookings/${held.body.id}/pay`,
      c.token,
      undefined,
      withKey(),
    ).expect(200);
    await call('post', '/payments/fake/capture', c.token, { orderId: order.body.orderId }).expect(
      200,
    );
    await settle();

    const day = time.now.toISOString().slice(0, 10);
    const q = `?temple=${temple.id}&from=${day}&to=${day}`;
    const settler = await staff(['temples.settlement']);
    const manage = await staff(['temples.manage']);
    const chadawa = await staff(['chadawa.manage']);
    const none = await staff(['pandits.view']);
    await call('get', `/admin/settlements${q}`, c.token).expect(403);
    await call('get', `/admin/settlements${q}`, manage.token).expect(403);
    await call('get', `/admin/settlements${q}`, null).expect(401);

    const report = await call('get', `/admin/settlements${q}`, settler.token).expect(200);
    expect(report.body.temple).toEqual({ id: temple.id, name: temple.name });
    expect(report.body).toMatchObject({ from: day, to: day });
    expect(report.body.totals).toEqual({
      chadawaCount: 0,
      offeringsCapturedPaise: 0,
      transferredPaise: 99_000,
      refundedPaise: 0,
      feesKeptPaise: 0,
      feeGstPaise: 0,
      pujaGrossPaise: 110_000,
      commissionPaise: 11_000,
      netTransferredPaise: 99_000,
    });
    expect(report.body.lines).toEqual([
      {
        kind: 'temple_puja',
        reference: held.body.reference,
        at: expect.any(String),
        grossPaise: 110_000,
        retainedPaise: 11_000,
        transferredPaise: 99_000,
        refundedPaise: 0,
        transferStatus: 'processed',
      },
    ]);
    expect(report.body.drift).toEqual([]);
    expect(report.headers['cache-control']).toContain('no-store');

    // range rules: more than 92 days, reversed, unreal, unknown params, a missing temple
    await call(
      'get',
      `/admin/settlements?temple=${temple.id}&from=2026-01-01&to=2026-04-03`,
      settler.token,
    ).expect(400);
    await call(
      'get',
      `/admin/settlements?temple=${temple.id}&from=2026-01-01&to=2026-04-02`,
      settler.token,
    ).expect(200);
    await call(
      'get',
      `/admin/settlements?temple=${temple.id}&from=2026-12-02&to=2026-12-01`,
      settler.token,
    ).expect(400);
    await call(
      'get',
      `/admin/settlements?temple=${temple.id}&from=2026-02-30&to=2026-03-01`,
      settler.token,
    ).expect(400);
    await call('get', `/admin/settlements?temple=${temple.id}&from=${day}`, settler.token).expect(
      400,
    );
    await call('get', `/admin/settlements?temple=nope&from=${day}&to=${day}`, settler.token).expect(
      400,
    );
    await call(
      'get',
      `/admin/settlements?temple=00000000-0000-4000-8000-00000000000b&from=${day}&to=${day}`,
      settler.token,
    ).expect(404);

    const before = h.settlements.audits.length;
    const csv = await call('get', `/admin/settlements/export.csv${q}`, settler.token)
      .buffer(true)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toBe(
      `attachment; filename="settlement-${day}-to-${day}.csv"`,
    );
    expect(csv.headers['cache-control']).toContain('no-store');
    const text = csv.text;
    const rows = text.trimEnd().split('\r\n');
    expect(rows[0]).toBe(
      'kind,reference,captured_at_ist,gross_paise,retained_paise,fee_gst_paise,transferred_paise,refunded_paise,transfer_status',
    );
    expect(rows[1]).toMatch(
      new RegExp(`^temple_puja,${held.body.reference},.+,110000,11000,,99000,0,processed$`),
    );
    expect(h.settlements.audits).toHaveLength(before + 1);
    expect(h.settlements.audits.at(-1)).toMatchObject({
      action: 'settlement.export',
      targetType: 'temple',
      targetId: temple.id,
    });
    await call('get', `/admin/settlements/export.csv${q}`, manage.token).expect(403);

    // the read-only lookup: any ONE of the three temple permissions, id and name only
    for (const who of [settler, manage, chadawa, admin]) {
      const r = await call('get', '/admin/temples-lookup', who.token).expect(200);
      expect(r.body.items.find((t: { id: string }) => t.id === temple.id)).toEqual({
        id: temple.id,
        name: temple.name,
      });
      for (const item of r.body.items as object[])
        expect(Object.keys(item).sort()).toEqual(['id', 'name']);
    }
    await call('get', '/admin/temples-lookup', none.token).expect(403);
    await call('get', '/admin/temples-lookup', c.token).expect(403);
    await call('get', '/admin/temples-lookup', null).expect(401);
  });
});

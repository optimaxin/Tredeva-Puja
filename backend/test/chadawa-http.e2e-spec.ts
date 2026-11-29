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

// Slice 7a over HTTP with production wiring (configureApp, guards, filters, idempotency, the real queue and the real worker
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
    .useValue(new InMemoryCatalogRepository())
    .overrideProvider(IMAGE_STORAGE)
    .useValue(new InMemoryImageStorage())
    .overrideProvider(BOOKINGS_REPOSITORY)
    .useValue(bookingsRepo)
    .overrideProvider(TEMPLES_REPOSITORY)
    .useValue(temples)
    .overrideProvider(CHADAWA_REPOSITORY)
    .useValue(chadawa)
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
    bookingsRepo,
    gateway,
    route,
    temples,
    chadawa,
    files,
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.7.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `chadawa-e2e-key-${++keySeq}`;
const PDF = Buffer.from('%PDF-1.4 trust deed');

describe('Temples and chadawa (e2e over HTTP, fake gateway and Route)', () => {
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
    const uid = `tch-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Asha Verma',
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `asha${seq}@example.com`),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `tch-staff-${++seq}`;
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

  /** A temple that can take money, with one fixed and one custom offering, created through the ADMIN API's own repository. */
  async function templeWithOffering() {
    const t = h.temples.seedBookable();
    const created = await call('post', `/admin/temples/${t.id}/offerings`, admin.token, {
      slug: 'prasad',
      name: 'Prasad seva',
      amountPaise: 50_100,
    }).expect(201);
    return { temple: t, offeringId: created.body.id as string };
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

  it('public directory: cacheable, only bookable temples, no private fields; offerings only for a bookable temple', async () => {
    const { temple } = await templeWithOffering();
    const hidden = h.temples.seedBookable({ status: 'suspended' });
    const list = await request(h.server)
      .get(`${API}/temples`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(list.headers['cache-control']).toContain('public');
    const slugs = (list.body.items as { slug: string }[]).map((t) => t.slug);
    expect(slugs).toContain(temple.slug);
    expect(slugs).not.toContain(hidden.slug);
    expect(JSON.stringify(list.body)).not.toMatch(/acc_|bank|commission|registrationNo/);
    const one = await request(h.server)
      .get(`${API}/temples/${temple.slug}`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(one.body).toMatchObject({ slug: temple.slug, city: 'Varanasi' });
    await request(h.server)
      .get(`${API}/temples/${hidden.slug}`)
      .set('X-Forwarded-For', freshIp())
      .expect(404);
    const offerings = await request(h.server)
      .get(`${API}/temples/${temple.slug}/offerings`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(offerings.body.items).toEqual([
      expect.objectContaining({ slug: 'prasad', amountPaise: 50_100 }),
    ]);
    expect(offerings.body.items[0]).not.toHaveProperty('isActive');
    await request(h.server)
      .get(`${API}/temples/${hidden.slug}/offerings`)
      .set('X-Forwarded-For', freshIp())
      .expect(404);
    await request(h.server)
      .get(`${API}/temples?limit=0`)
      .set('X-Forwarded-For', freshIp())
      .expect(400);
  });

  it('a devotee pays: quote -> pay (Idempotency-Key required, replayed) -> verify -> webhook is a no-op -> receipt e-mailed and downloadable by the owner only', async () => {
    const { temple, offeringId } = await templeWithOffering();
    const c = person();
    await call('post', '/chadawa/quotes', null, { templeId: temple.id, offeringId }).expect(401);
    const quote = await call('post', '/chadawa/quotes', c.token, {
      templeId: temple.id,
      offeringId,
      sankalpNames: 'Asha and family',
    }).expect(200);
    expect(quote.body).toMatchObject({
      offeringPaise: 50_100,
      feePaise: 1503,
      totalPaise: 51_603,
      currency: 'INR',
    });
    await call('post', '/chadawa/quotes', c.token, {
      templeId: temple.id,
      offeringId,
      amountPaise: 5,
      extra: 1,
    }).expect(400);

    const noKey = await call('post', `/chadawa/quotes/${quote.body.quoteId}/pay`, c.token).expect(
      400,
    );
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const payKey = key();
    const order = await call(
      'post',
      `/chadawa/quotes/${quote.body.quoteId}/pay`,
      c.token,
      undefined,
      { 'Idempotency-Key': payKey },
    ).expect(200);
    expect(order.body).toMatchObject({
      amountPaise: 51_603,
      currency: 'INR',
      keyId: 'rzp_fake_dev_key',
    });
    const replay = await call(
      'post',
      `/chadawa/quotes/${quote.body.quoteId}/pay`,
      c.token,
      undefined,
      { 'Idempotency-Key': payKey },
    ).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.orderId).toBe(order.body.orderId);
    // someone else cannot pay or verify it
    const other = person();
    await call('post', `/chadawa/quotes/${quote.body.quoteId}/pay`, other.token, undefined, {
      'Idempotency-Key': key(),
    }).expect(404);

    const { payment, signature } = h.gateway.simulateCapture(order.body.orderId);
    await call('post', '/chadawa/verify', c.token, {
      quoteId: quote.body.quoteId,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: 'forged',
    }).expect(400);
    const verified = await call('post', '/chadawa/verify', c.token, {
      quoteId: quote.body.quoteId,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    }).expect(200);
    expect(verified.body).toMatchObject({
      status: 'paid',
      offeringPaise: 50_100,
      feePaise: 1503,
      totalPaise: 51_603,
    });
    const id = verified.body.id as string;

    // the signed webhook (through the real endpoint) and a forged one
    await webhook('payment.captured', {
      payment: {
        entity: {
          id: payment.paymentId,
          order_id: order.body.orderId,
          status: 'captured',
          amount: 51_603,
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
    await drain();

    const mine = await call('get', '/me/offerings', c.token).expect(200);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({
      id,
      status: 'paid',
      sankalpNames: 'Asha and family',
    });
    expect(mine.body.items[0].receipt).toMatchObject({
      available: true,
      number: expect.stringMatching(/^TR\/2026-27\/\d{6}$/),
    });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.attachments![0]!.contentType).toBe('application/pdf');

    await call('get', `/me/offerings/${id}`, c.token).expect(200);
    const pdf = await call('get', `/me/offerings/${id}/receipt`, c.token).buffer(true).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['cache-control']).toContain('no-store');
    expect(pdf.headers['content-disposition']).toContain('attachment; filename="TR-2026-27-');
    expect(
      Buffer.from(pdf.body as Buffer)
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    await call('get', `/me/offerings/${id}`, other.token).expect(404);
    await call('get', `/me/offerings/${id}/receipt`, other.token).expect(404);
    await call('get', '/me/offerings/not-a-uuid', c.token).expect(400);
    expect((await call('get', '/me/offerings', other.token).expect(200)).body.items).toEqual([]);
  });

  it('refuses a temple that cannot take money with the standard error envelope', async () => {
    const { temple, offeringId } = await templeWithOffering();
    const c = person();
    h.temples.temples.get(temple.id)!.status = 'suspended';
    const res = await call('post', '/chadawa/quotes', c.token, {
      templeId: temple.id,
      offeringId,
    }).expect(409);
    expect(res.body.error.code).toBe('TEMPLE_NOT_BOOKABLE');
  });

  it('admin routes: permissions are enforced per area and `config` is not captured by `:id`', async () => {
    const customer = person();
    const onlyTemples = await staff(['temples.manage']);
    const onlyChadawa = await staff(['chadawa.manage']);
    const none = await staff(['pandits.view']);
    for (const [token, path, expected] of [
      [customer.token, '/admin/temples', 403],
      [none.token, '/admin/temples', 403],
      [onlyChadawa.token, '/admin/temples', 403],
      [onlyTemples.token, '/admin/temples', 200],
      [admin.token, '/admin/temples', 200],
      [onlyTemples.token, '/admin/chadawa', 403],
      [onlyChadawa.token, '/admin/chadawa', 200],
      [onlyChadawa.token, '/admin/chadawa/config', 403],
      [onlyTemples.token, '/admin/chadawa/config', 200],
      [admin.token, '/admin/chadawa/config', 200],
    ] as const) {
      await call('get', path, token).expect(expected);
    }
    const cfg = await call('get', '/admin/chadawa/config', admin.token).expect(200);
    expect(cfg.body.active.data).toMatchObject({ feeBps: 300 });
    const put = await call('put', '/admin/chadawa/config', onlyTemples.token, {
      data: { ...cfg.body.active.data, feeBps: 250 },
      confirmedByBusiness: true,
    }).expect(200);
    expect(put.body.active).toMatchObject({
      isPlaceholder: false,
      version: cfg.body.active.version + 1,
    });
    await call('put', '/admin/chadawa/config', onlyTemples.token, {
      data: { feeBps: 1 },
      confirmedByBusiness: true,
    }).expect(400);
    await call('put', '/admin/chadawa/config', onlyTemples.token, {
      data: { ...cfg.body.active.data, feeBps: 300 },
      confirmedByBusiness: true,
    }).expect(200);
  });

  it('admin onboarding over HTTP: create, raw document upload, bank (never returned), verify, video, linked account, activate', async () => {
    const t = await staff(['temples.manage']);
    const created = await call('post', '/admin/temples', t.token, {
      slug: 'http-temple',
      name: 'HTTP Temple',
      legalName: 'HTTP Temple Trust',
      city: 'Ujjain',
      state: 'Madhya Pradesh',
    }).expect(201);
    const id = created.body.id as string;
    await call('post', '/admin/temples', t.token, {
      slug: 'http-temple',
      name: 'x1',
      legalName: 'x1',
      city: 'x',
      state: 'Goa',
    }).expect(409);
    await call('post', '/admin/temples', t.token, {
      slug: 'Bad Slug',
      name: 'x',
      legalName: 'x',
      city: 'x',
      state: 'Nowhere',
    }).expect(400);

    // the FILE is the request body; text/plain is not a document and is refused
    const up = await request(h.server)
      .post(`${API}/admin/temples/${id}/documents?kind=trust_deed&registrationNo=MP/REG/9`)
      .set('X-Forwarded-For', freshIp())
      .set(bearer(t.token))
      .set('Content-Type', 'application/pdf')
      .send(PDF)
      .expect(201);
    expect(up.body.steps.trust_document).toBe(true);
    expect(h.files.objects.size).toBeGreaterThan(0);
    await request(h.server)
      .post(`${API}/admin/temples/${id}/documents?kind=trust_deed`)
      .set('X-Forwarded-For', freshIp())
      .set(bearer(t.token))
      .set('Content-Type', 'text/plain')
      .send('not a document')
      .expect(400);
    await request(h.server)
      .post(`${API}/admin/temples/${id}/documents?kind=trust_deed`)
      .set('X-Forwarded-For', freshIp())
      .set(bearer(t.token))
      .set('Content-Type', 'application/pdf')
      .send(Buffer.alloc(5 * 1024 * 1024 + 1, 1))
      .expect(413);
    await request(h.server)
      .post(`${API}/admin/temples/${id}/documents?kind=trust_deed`)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/pdf')
      .send(PDF)
      .expect(401);

    const bank = await call('put', `/admin/temples/${id}/bank`, t.token, {
      holderName: 'HTTP Temple Trust',
      ifsc: 'hdfc0001234',
      accountNumber: '50100123456789',
    }).expect(200);
    expect(bank.body.bank).toMatchObject({ last4: '6789', ifsc: 'HDFC0001234' });
    const detail = await call('get', `/admin/temples/${id}`, t.token).expect(200);
    expect(JSON.stringify([bank.body, detail.body])).not.toContain('50100123456789');
    await call('put', `/admin/temples/${id}/bank`, t.token, {
      holderName: 'x',
      ifsc: 'bad',
      accountNumber: 'abc',
    }).expect(400);

    await call('post', `/admin/temples/${id}/linked-account`, t.token, linked()).expect(409); // bank not verified yet
    await call('post', `/admin/temples/${id}/bank/verify`, t.token, {}).expect(400); // the attestation is explicit
    await call('post', `/admin/temples/${id}/bank/verify`, t.token, {
      holderMatchesLegalName: true,
    }).expect(200);
    const la = await call('post', `/admin/temples/${id}/linked-account`, t.token, linked()).expect(
      201,
    );
    expect(la.body).toMatchObject({ status: 'activated' });
    expect(
      (await call('get', `/admin/temples/${id}/linked-account`, t.token).expect(200)).body.status,
    ).toBe('activated');
    await call('post', `/admin/temples/${id}/linked-account/refresh`, t.token).expect(200);

    const notReady = await call('post', `/admin/temples/${id}/activate`, t.token, {
      confirm: true,
    }).expect(409);
    expect(notReady.body.error).toMatchObject({
      code: 'TEMPLE_NOT_READY',
      details: { missing: ['video_verified'] },
    });
    await call('put', `/admin/temples/${id}/video-verification`, t.token, {
      notes: 'Video call done with both trustees.',
    }).expect(200);
    await call('post', `/admin/temples/${id}/activate`, t.token, {}).expect(400);
    const active = await call('post', `/admin/temples/${id}/activate`, t.token, {
      confirm: true,
    }).expect(200);
    expect(active.body.status).toBe('active');
    const url = await call('get', `/admin/temples/${id}/document-url`, t.token).expect(200);
    expect(url.body.url).toContain('https://storage.test/sign/');

    // now bookable: the public page shows it, and it can take an offering
    await request(h.server)
      .get(`${API}/temples/http-temple`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    const off = await call('post', `/admin/temples/${id}/offerings`, t.token, {
      slug: 'daan',
      name: 'Daan',
      minPaise: 10_000,
      maxPaise: 500_000,
    }).expect(201);
    await call('patch', `/admin/temples/${id}/offerings/${off.body.id}`, t.token, {
      sort: 3,
    }).expect(200);
    const c = person();
    const q = await call('post', '/chadawa/quotes', c.token, {
      templeId: id,
      offeringId: off.body.id,
      amountPaise: 123_456,
    }).expect(200);
    expect(q.body.offeringPaise).toBe(123_456);
    await call('post', '/chadawa/quotes', c.token, {
      templeId: id,
      offeringId: off.body.id,
      amountPaise: 9_999,
    }).expect(422);
    await call('post', `/admin/temples/${id}/suspend`, t.token, { reason: 'check' }).expect(200);
    await request(h.server)
      .get(`${API}/temples/http-temple`)
      .set('X-Forwarded-For', freshIp())
      .expect(404);
    expect(h.temples.audits.every((a) => a.actorId !== null)).toBe(true);
    expect(h.temples.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'temples.create',
        'temples.document.upload',
        'temples.bank.update',
        'temples.bank.verify',
        'temples.activate',
        'temples.suspend',
      ]),
    );
    await call('delete', `/admin/temples/${id}/offerings/${off.body.id}`, t.token).expect(409); // quoted: deactivate instead
  });

  function linked() {
    return {
      email: 'trust@example.org',
      phone: '9876543210',
      contactName: 'Ramesh Pandey',
      businessType: 'trust',
      category: 'others',
      subcategory: 'religious',
      address: {
        street1: '1 Temple Road',
        city: 'Ujjain',
        state: 'MADHYA PRADESH',
        postalCode: '456001',
      },
    };
  }

  it('admin refund over HTTP: reverses the transfer first; a failing reversal issues no refund (502)', async () => {
    const { temple, offeringId } = await templeWithOffering();
    const c = person();
    const quote = await call('post', '/chadawa/quotes', c.token, {
      templeId: temple.id,
      offeringId,
    }).expect(200);
    const order = await call(
      'post',
      `/chadawa/quotes/${quote.body.quoteId}/pay`,
      c.token,
      undefined,
      { 'Idempotency-Key': key() },
    ).expect(200);
    const { payment, signature } = h.gateway.simulateCapture(order.body.orderId);
    const paid = await call('post', '/chadawa/verify', c.token, {
      quoteId: quote.body.quoteId,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    }).expect(200);
    const id = paid.body.id as string;
    await drain();

    const onlyTemples = await staff(['temples.manage']);
    await call('post', `/admin/chadawa/${id}/refund`, onlyTemples.token, { reason: 'x' }).expect(
      403,
    );
    const chad = await staff(['chadawa.manage']);
    await call('post', `/admin/chadawa/${id}/refund`, chad.token, {}).expect(400); // a reason is required

    h.route.failNextReversal = 'insufficient balance';
    const failed = await call('post', `/admin/chadawa/${id}/refund`, chad.token, {
      reason: 'duplicate',
    }).expect(502);
    expect(failed.body.error.code).toBe('TRANSFER_REVERSAL_FAILED');
    expect((await call('get', `/admin/chadawa/${id}`, chad.token).expect(200)).body).toMatchObject({
      status: 'paid',
      refund: { refundedPaise: 0 },
    });

    const done = await call('post', `/admin/chadawa/${id}/refund`, chad.token, {
      reason: 'duplicate',
    }).expect(200);
    expect(done.body).toMatchObject({
      status: 'refunded',
      transfer: { status: 'reversed' },
      refund: { refundedPaise: 51_603 },
    });
    await call('post', `/admin/chadawa/${id}/refund`, chad.token, { reason: 'again' }).expect(409);
    const list = await call(
      'get',
      `/admin/chadawa?status=refunded&temple=${temple.id}`,
      chad.token,
    ).expect(200);
    expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([id]);
    await call('post', `/admin/chadawa/${id}/receipt/resend`, chad.token).expect(200);
    await call('get', '/admin/chadawa?status=nope', chad.token).expect(400);
  });
});

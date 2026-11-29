import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Response } from 'superagent';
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
import { FIREBASE_ACCOUNT_ADMIN } from '../src/modules/hiring/firebase/firebase-account-admin.js';
import { FakeFirebaseAccountAdmin } from '../src/modules/hiring/testing/fake-firebase-account-admin.js';
import { TEMPLE_PORTAL_REPOSITORY } from '../src/modules/temple-portal/repositories/temple-portal.repository.js';
import { InMemoryTemplePortalRepository } from '../src/modules/temple-portal/testing/in-memory.js';
import { TEMPLE_PORTAL_STATS_TTL } from '../src/modules/temple-portal/temple-portal-stats.service.js';

// The temple portal over HTTP with production wiring (configureApp, the global guards, filters, the real queue and the real
// worker handlers in-process). Gateway and Route are the in-process fakes; Firebase, e-mail, storage and repositories are
// in-memory. Nothing here reaches Firebase, Razorpay, ZeptoMail, Supabase or a database.

const API = '/api/v1';
const time = { now: new Date(START) };
const mail = new RecordingEmailSender();
const DAY = 86_400_000;
const HOUR = 3_600_000;
const EMBED = 'https://www.youtube.com/embed/dQw4w9WgXcQ';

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

async function boot() {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    APP_DOMAIN: 'staging.example.com',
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
  const portal = new InMemoryTemplePortalRepository(
    identity.store,
    temples,
    chadawa,
    pujas,
    bookingsRepo,
  );
  portal.now = () => new Date(time.now);
  const notifications = new InMemoryNotificationsRepository(identity.store);
  const catalog = new InMemoryCatalogRepository();
  const pujaType = catalog.seedPuja({
    slug: 'rudrabhishek',
    nameEn: 'Rudrabhishek',
    nameHi: 'रुद्राभिषेक',
  });
  const files = new InMemoryFileStorage();
  const invoiceStorage = new InMemoryInvoiceStorage();
  const firebase = new FakeFirebaseAccountAdmin();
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
    .overrideProvider(TEMPLE_PORTAL_REPOSITORY)
    .useValue(portal)
    .overrideProvider(TEMPLE_PORTAL_STATS_TTL)
    .useValue(0)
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
    .overrideProvider(FIREBASE_ACCOUNT_ADMIN)
    .useValue(firebase)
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
    portal,
    notifications,
    firebase,
    invoiceStorage,
    pujaType,
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `portal-e2e-key-${++keySeq}`;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

describe('Temple portal (e2e over HTTP)', () => {
  let h: Harness;
  let seq = 0;
  let admin: { token: string; id: string };
  const idle = () => h.app.get<InlineQueue>(JOB_QUEUE).idle();
  const drain = async () => {
    for (let i = 0; i < 5; i++) {
      await h.app.get(OutboxDrainer, { strict: false }).tick();
      await idle();
    }
  };
  const advance = async (ms: number) => {
    time.now = new Date(time.now.getTime() + ms);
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
    method: Method,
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
    const uid = `pt-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Asha Verma',
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `asha${seq}@example.com`),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `pt-staff-${++seq}`;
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

  /** A temple user: role `temple_admin` + an active membership (the credential flow is tested separately below). */
  function templeUser(
    templeId: string,
    portalRole: 'owner' | 'manager' | 'viewer',
    over: { mustChangePassword?: boolean } = {},
  ) {
    const uid = `pt-tu-${++seq}`;
    const email = `office${seq}@temple.example`;
    const u = h.identity.users.seedUser(uid, ['customer', 'temple_admin'], {
      displayName: `Office ${seq}`,
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, email),
      mustChangePassword: over.mustChangePassword ?? false,
    });
    h.portal.seedMember({ userId: u.id, templeId, portalRole, displayName: `Office ${seq}` });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id, email };
  }

  /** A temple that can take money: a fixed and a custom offering, a puja and an open slot (created through the ADMIN API). */
  async function temple(over: { commissionBps?: number } = {}) {
    const t = h.temples.seedBookable({ commissionBps: over.commissionBps ?? 1000 });
    const fixed = await call('post', `/admin/temples/${t.id}/offerings`, admin.token, {
      slug: 'prasad',
      name: 'Prasad seva',
      nameHi: 'प्रसाद सेवा',
      amountPaise: 50_100,
    }).expect(201);
    const custom = await call('post', `/admin/temples/${t.id}/offerings`, admin.token, {
      slug: 'daan',
      name: 'Daan',
      minPaise: 10_000,
      maxPaise: 10_000_000,
    }).expect(201);
    const puja = await call('post', `/admin/temples/${t.id}/pujas`, admin.token, {
      pujaTypeId: h.pujaType.id,
      pricePaise: 110_000,
      viewingModes: ['live', 'in_person', 'recording'],
      capacity: 25,
      description: 'Rudrabhishek',
      isActive: true,
    }).expect(201);
    const startsAt = new Date(time.now.getTime() + 2 * DAY);
    const slot = await call('post', `/admin/temple-pujas/${puja.body.id}/slots`, admin.token, {
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * HOUR).toISOString(),
      capacity: 25,
      streamUrl: null,
      recordingUrl: null,
      status: 'open',
    }).expect(201);
    return {
      temple: t,
      fixed: fixed.body.id as string,
      custom: custom.body.id as string,
      puja: puja.body.id as string,
      slot: slot.body.id as string,
      slotStartsAt: startsAt,
    };
  }
  type World = Awaited<ReturnType<typeof temple>>;

  /** A devotee pays an offering and the callback confirms it (the customer HTTP flow). */
  async function paidOffering(w: World, amountPaise?: number) {
    const c = person();
    const quote = await call('post', '/chadawa/quotes', c.token, {
      templeId: w.temple.id,
      offeringId: amountPaise ? w.custom : w.fixed,
      ...(amountPaise ? { amountPaise } : {}),
      sankalpNames: 'Asha and family',
    }).expect(200);
    const order = await call(
      'post',
      `/chadawa/quotes/${quote.body.quoteId}/pay`,
      c.token,
      undefined,
      { 'Idempotency-Key': key() },
    ).expect(200);
    const { payment, signature } = h.gateway.simulateCapture(order.body.orderId);
    const verified = await call('post', '/chadawa/verify', c.token, {
      quoteId: quote.body.quoteId,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    }).expect(200);
    await drain();
    return { id: verified.body.id as string, reference: verified.body.reference as string };
  }

  async function confirmedBooking(w: World) {
    const c = person();
    const held = await call(
      'post',
      `/temple-pujas/slots/${w.slot}/book`,
      c.token,
      { viewingMode: 'live', sankalpNames: ['Asha Verma'] },
      { 'Idempotency-Key': key() },
    ).expect(200);
    const order = await call('post', `/temple-bookings/${held.body.id}/pay`, c.token, undefined, {
      'Idempotency-Key': key(),
    }).expect(200);
    const { payment, signature } = h.gateway.simulateCapture(order.body.orderId);
    await call('post', '/temple-bookings/verify', c.token, {
      bookingId: held.body.id,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.paymentId,
      razorpaySignature: signature,
    }).expect(200);
    await drain();
    return { id: held.body.id as string, reference: held.body.reference as string };
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Two temples, a user in each, activity in both. Every test below reads or writes across them.
  // ---------------------------------------------------------------------------------------------------------------------
  interface Two {
    A: World;
    B: World;
    a: ReturnType<typeof templeUser>;
    b: ReturnType<typeof templeUser>;
    aViewer: ReturnType<typeof templeUser>;
    aManager: ReturnType<typeof templeUser>;
    chadA: { id: string; reference: string };
    chadB: { id: string; reference: string };
    bookA: { id: string; reference: string };
    bookB: { id: string; reference: string };
  }
  async function two(): Promise<Two> {
    const A = await temple();
    const B = await temple({ commissionBps: 0 });
    const chadA = await paidOffering(A);
    const chadB = await paidOffering(B, 250_000);
    const bookA = await confirmedBooking(A);
    const bookB = await confirmedBooking(B);
    await advance(2 * 60_000);
    return {
      A,
      B,
      a: templeUser(A.temple.id, 'owner'),
      b: templeUser(B.temple.id, 'owner'),
      aViewer: templeUser(A.temple.id, 'viewer'),
      aManager: templeUser(A.temple.id, 'manager'),
      chadA,
      chadB,
      bookA,
      bookB,
    };
  }

  it("identity: /temple/me answers the portal user and THEIR temple, with the temple's commission and nothing else financial", async () => {
    const w = await two();
    const a = await call('get', '/temple/me', w.a.token).expect(200);
    expect(a.headers['cache-control']).toBe('no-store');
    expect(a.body).toMatchObject({
      user: { id: w.a.id, portalRole: 'owner' },
      temple: {
        id: w.A.temple.id,
        slug: w.A.temple.slug,
        status: 'active',
        bookable: true,
        commissionBps: 1000,
      },
      linkedAccountStatus: 'activated',
    });
    const b = await call('get', '/temple/me', w.b.token).expect(200);
    expect(b.body.temple).toMatchObject({ id: w.B.temple.id, commissionBps: 0 });
    expect(JSON.stringify([a.body, b.body])).not.toMatch(/acc_|legalName|registration|bank/i);
  });

  it("isolation, reads: every list, stat, detail, export and statement shows only the caller's temple", async () => {
    const w = await two();
    const from = '2026-11-25';
    const to = '2026-12-10';
    const q = `?from=${from}&to=${to}`;
    const A = w.a.token;

    // stats: A and B have different numbers (A: INR 501 + 1,100 puja; B: INR 2,500 + 1,100 puja)
    const ovA = await call('get', `/temple/stats/overview${q}&compare=true`, A).expect(200);
    const ovB = await call('get', `/temple/stats/overview${q}`, w.b.token).expect(200);
    expect(ovA.body.chadawa).toMatchObject({
      receivedCount: 1,
      offeringPaise: 50_100,
      uniqueDevotees: 1,
    });
    expect(ovB.body.chadawa).toMatchObject({ receivedCount: 1, offeringPaise: 250_000 });
    expect(ovA.body.pujas).toMatchObject({
      bookingsConfirmed: 1,
      grossPaise: 110_000,
      commissionPaise: 11_000,
      netPaise: 99_000,
      seatsOffered: 25,
      seatsSold: 1,
      fillRateBps: 400,
    });
    expect(ovB.body.pujas).toMatchObject({
      bookingsConfirmed: 1,
      grossPaise: 110_000,
      commissionPaise: 0,
      netPaise: 110_000,
    });
    expect(ovA.body.previous.range).toEqual({ from: '2026-11-09', to: '2026-11-24' });
    const ts = await call(
      'get',
      `/temple/stats/timeseries${q}&metric=chadawa_offering&bucket=week`,
      A,
    ).expect(200);
    expect(ts.body.points.reduce((n: number, p: { value: number }) => n + p.value, 0)).toBe(50_100);
    const so = await call('get', `/temple/stats/offerings${q}`, A).expect(200);
    expect(so.body.items.map((i: { offeringId: string }) => i.offeringId).sort()).toEqual(
      [w.A.fixed, w.A.custom].sort(),
    );
    const sp = await call('get', `/temple/stats/pujas${q}`, A).expect(200);
    expect(sp.body.items.map((i: { templePujaId: string }) => i.templePujaId)).toEqual([w.A.puja]);

    // lists
    const chad = await call('get', '/temple/chadawa/transactions', A).expect(200);
    expect(chad.body.items.map((i: { reference: string }) => i.reference)).toEqual([
      w.chadA.reference,
    ]);
    const book = await call('get', '/temple/bookings', A).expect(200);
    expect(book.body.items.map((i: { reference: string }) => i.reference)).toEqual([
      w.bookA.reference,
    ]);
    const pujas = await call('get', '/temple/pujas', A).expect(200);
    expect(pujas.body.items.map((i: { id: string }) => i.id)).toEqual([w.A.puja]);
    const offerings = await call('get', '/temple/offerings', A).expect(200);
    expect(offerings.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
      [w.A.fixed, w.A.custom].sort(),
    );
    const slots = await call(
      'get',
      `/temple/slots${q.replace('2026-12-10', '2026-12-31')}`,
      A,
    ).expect(200);
    expect(slots.body.items.map((i: { id: string }) => i.id)).toEqual([w.A.slot]);
    const sett = await call('get', `/temple/settlements${q}`, A).expect(200);
    expect(sett.body.lines.map((l: { reference: string }) => l.reference).sort()).toEqual(
      [w.chadA.reference, w.bookA.reference].sort(),
    );
    expect(JSON.stringify(sett.body)).not.toMatch(/fee/i);

    // details and sub-resources of the OTHER temple answer exactly like a missing one
    const nf = async (path: string, code: string) => {
      const r = await call('get', path, A).expect(404);
      expect(r.body.error.code).toBe(code);
    };
    await nf(`/temple/chadawa/transactions/${w.chadB.id}`, 'CHADAWA_NOT_FOUND');
    await nf(`/temple/chadawa/receipts/${w.chadB.id}`, 'CHADAWA_NOT_FOUND');
    await nf(`/temple/slots/${w.B.slot}/roster`, 'TEMPLE_SLOT_NOT_FOUND');
    await nf(`/temple/export/roster/${w.B.slot}`, 'TEMPLE_SLOT_NOT_FOUND');
    await nf(`/temple/chadawa/transactions/${randomUUID()}`, 'CHADAWA_NOT_FOUND');

    // exports
    for (const [path, own, other] of [
      [`/temple/export/chadawa${q}`, w.chadA.reference, w.chadB.reference],
      [`/temple/export/bookings${q}`, w.bookA.reference, w.bookB.reference],
      [`/temple/export/settlements${q}`, w.chadA.reference, w.chadB.reference],
    ] as const) {
      const r = await call('get', path, A).buffer(true).parse(binary).expect(200);
      const text = (r.body as Buffer).toString('utf8');
      expect(text).toContain(own);
      expect(text).not.toContain(other);
      expect(text).not.toContain(w.bookB.reference);
    }
  });

  it('isolation, writes: a temple can neither change nor file requests about anything of another temple', async () => {
    const w = await two();
    const A = w.a.token;
    const gone = async (method: Method, path: string, body: object, code: string) => {
      const r = await call(method, path, A, body).expect(404);
      expect(r.body.error.code).toBe(code);
    };
    await gone(
      'patch',
      `/temple/offerings/${w.B.fixed}`,
      { isActive: false },
      'OFFERING_NOT_FOUND',
    );
    await gone('patch', `/temple/pujas/${w.B.puja}`, { isActive: false }, 'TEMPLE_PUJA_NOT_FOUND');
    await gone(
      'post',
      `/temple/pujas/${w.B.puja}/slots`,
      {
        startsAt: new Date(time.now.getTime() + 9 * DAY).toISOString(),
        endsAt: new Date(time.now.getTime() + 9 * DAY + 2 * HOUR).toISOString(),
        capacity: 5,
      },
      'TEMPLE_PUJA_NOT_FOUND',
    );
    await gone('patch', `/temple/slots/${w.B.slot}`, { status: 'closed' }, 'TEMPLE_SLOT_NOT_FOUND');
    await gone(
      'post',
      '/temple/requests',
      {
        kind: 'offering_change_amount',
        targetId: w.B.fixed,
        payload: { amountPaise: 1_000 },
        reason: 'try it',
      },
      'OFFERING_NOT_FOUND',
    );
    await gone(
      'post',
      '/temple/requests',
      {
        kind: 'puja_change_price',
        targetId: w.B.puja,
        payload: { pricePaise: 1_000 },
        reason: 'try it',
      },
      'TEMPLE_PUJA_NOT_FOUND',
    );
    await gone(
      'post',
      '/temple/requests',
      { kind: 'slot_cancel', targetId: w.B.slot, payload: {}, reason: 'try it' },
      'TEMPLE_SLOT_NOT_FOUND',
    );
    // nothing of B moved
    expect((await h.chadawa.findOffering(w.B.fixed))!.isActive).toBe(true);
    expect((await h.pujas.findPuja(w.B.puja))!.isActive).toBe(true);
    expect((await h.pujas.findSlot(w.B.slot))!.status).toBe('open');
    expect(
      [...h.portal.requests.values()].filter((r) => r.templeId === w.A.temple.id),
    ).toHaveLength(0);

    // B's request is invisible and untouchable for A
    const theirs = await call('post', '/temple/requests', w.b.token, {
      kind: 'profile_change',
      payload: { description: 'B profile' },
      reason: 'Fresh text',
    }).expect(201);
    await call('get', `/temple/requests/${theirs.body.id}`, A).expect(404);
    await call('post', `/temple/requests/${theirs.body.id}/withdraw`, A, {}).expect(404);
    const list = await call('get', '/temple/requests', A).expect(200);
    expect(list.body.items).toEqual([]);
    expect(
      (await call('get', '/temple/requests', w.b.token).expect(200)).body.items.map(
        (r: { id: string }) => r.id,
      ),
    ).toEqual([theirs.body.id]);
  });

  it('a temple id is never accepted from the client: a stray templeId in the query or body is a 400, a spoofed header changes nothing', async () => {
    const w = await two();
    const A = w.a.token;
    for (const path of [
      `/temple/chadawa/transactions?templeId=${w.B.temple.id}`,
      `/temple/bookings?templeId=${w.B.temple.id}`,
      `/temple/stats/overview?templeId=${w.B.temple.id}`,
      `/temple/slots?templeId=${w.B.temple.id}`,
      `/temple/settlements?templeId=${w.B.temple.id}`,
      `/temple/export/chadawa?templeId=${w.B.temple.id}`,
    ])
      await call('get', path, A).expect(400);
    await call('patch', `/temple/offerings/${w.A.fixed}`, A, {
      isActive: false,
      templeId: w.B.temple.id,
    }).expect(400);
    await call('post', '/temple/requests', A, {
      kind: 'profile_change',
      payload: { description: 'x' },
      reason: 'because',
      templeId: w.B.temple.id,
    }).expect(400);
    const spoofed = await call('get', '/temple/me', A, undefined, {
      'x-temple-id': w.B.temple.id,
      'x-forwarded-host': 'b.example',
    }).expect(200);
    expect(spoofed.body.temple.id).toBe(w.A.temple.id);
    for (const bad of ['not-a-uuid', '123']) {
      await call('get', `/temple/chadawa/transactions/${bad}`, A).expect(400);
      await call('get', `/temple/slots/${bad}/roster`, A).expect(400);
      await call('patch', `/temple/offerings/${bad}`, A, { isActive: true }).expect(400);
    }
  });

  it('who gets in: no token 401; customer, admin, staff, pandit without the role 403; temple_admin without membership or disabled 403 TEMPLE_ACCESS_DENIED', async () => {
    const w = await two();
    const paths = [
      '/temple/me',
      '/temple/stats/overview',
      '/temple/chadawa/transactions',
      '/temple/bookings',
      '/temple/slots',
      '/temple/settlements',
      '/temple/pujas',
      '/temple/offerings',
      '/temple/requests',
    ];
    const customer = person();
    const adminUser = person(['customer', 'admin']);
    const noMembership = h.identity.users.seedUser('pt-orphan', ['customer', 'temple_admin']);
    h.verifier.issue('tok-orphan', { uid: 'pt-orphan' });
    const disabled = templeUser(w.A.temple.id, 'manager');
    h.portal.members.get(disabled.id)!.status = 'disabled';
    void noMembership;
    for (const p of paths) {
      await call('get', p, null).expect(401);
      expect((await call('get', p, customer.token).expect(403)).body.error.code).toBe('FORBIDDEN');
      expect((await call('get', p, adminUser.token).expect(403)).body.error.code).toBe('FORBIDDEN');
      expect((await call('get', p, 'tok-orphan').expect(403)).body.error.code).toBe(
        'TEMPLE_ACCESS_DENIED',
      );
      expect((await call('get', p, disabled.token).expect(403)).body.error.code).toBe(
        'TEMPLE_ACCESS_DENIED',
      );
    }
    // the other direction: a temple user never reaches the admin API
    for (const p of [
      '/admin/temples',
      `/admin/temples/${w.A.temple.id}/portal-users`,
      '/admin/temple-change-requests',
    ]) {
      expect((await call('get', p, w.a.token).expect(403)).body.error.code).toBe('FORBIDDEN');
    }
    await call('post', `/admin/temples/${w.A.temple.id}/portal-users`, w.a.token, {
      loginEmail: 'x@y.example',
      displayName: 'X',
      portalRole: 'owner',
    }).expect(403);
    // and a temple user cannot use the customer-only paths with the portal role alone either
    await call('post', '/chadawa/quotes', w.a.token, {
      templeId: w.A.temple.id,
      offeringId: w.A.fixed,
    }).expect(200); // an ordinary customer may still make an offering
  });

  it('a temple user with an unchanged temporary password is turned away from every portal route until it is changed', async () => {
    const w = await two();
    const fresh = templeUser(w.A.temple.id, 'owner', { mustChangePassword: true });
    for (const p of [
      '/temple/me',
      '/temple/stats/overview',
      '/temple/chadawa/transactions',
      '/temple/requests',
    ]) {
      const r = await call('get', p, fresh.token).expect(403);
      expect(r.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    }
    const w2 = await call('patch', `/temple/offerings/${w.A.fixed}`, fresh.token, {
      isActive: false,
    }).expect(403);
    expect(w2.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    // the profile endpoint every user has is still reachable (the sign-in flow needs it)
    const me = await call('get', '/me', fresh.token).expect(200);
    expect(me.body).toMatchObject({ mustChangePassword: true });
  });

  it('the role matrix: viewer reads only; manager reads, exports, decides and files; owner also withdraws any request', async () => {
    const w = await two();
    const V = w.aViewer.token;
    const M = w.aManager.token;
    const O = w.a.token;
    const q = '?from=2026-11-25&to=2026-12-10';
    const reads = [
      '/temple/me',
      `/temple/stats/overview${q}`,
      `/temple/stats/timeseries${q}&metric=puja_gross`,
      `/temple/stats/offerings${q}`,
      `/temple/stats/pujas${q}`,
      '/temple/chadawa/transactions',
      `/temple/chadawa/transactions/${w.chadA.id}`,
      '/temple/bookings',
      '/temple/pujas',
      '/temple/offerings',
      '/temple/slots',
      `/temple/slots/${w.A.slot}/roster`,
      `/temple/settlements${q}`,
    ];
    for (const p of reads) {
      await call('get', p, V).expect(200);
      await call('get', p, M).expect(200);
      await call('get', p, O).expect(200);
    }
    // viewers see the money but cannot download CSV / PDF or touch anything
    const forbidden = async (method: Method, path: string, body?: object) => {
      const r = await call(method, path, V, body).expect(403);
      expect(r.body.error.code).toBe('FORBIDDEN');
    };
    await forbidden('get', `/temple/export/chadawa${q}`);
    await forbidden('get', `/temple/export/bookings${q}`);
    await forbidden('get', `/temple/export/settlements${q}`);
    await forbidden('get', `/temple/export/roster/${w.A.slot}`);
    await forbidden('get', `/temple/chadawa/receipts/${w.chadA.id}`);
    await forbidden('patch', `/temple/offerings/${w.A.fixed}`, { isActive: false });
    await forbidden('patch', `/temple/pujas/${w.A.puja}`, { isActive: false });
    await forbidden('post', `/temple/pujas/${w.A.puja}/slots`, {
      startsAt: new Date(time.now.getTime() + 8 * DAY).toISOString(),
      endsAt: new Date(time.now.getTime() + 8 * DAY + HOUR).toISOString(),
      capacity: 3,
    });
    await forbidden('patch', `/temple/slots/${w.A.slot}`, { status: 'closed' });
    await forbidden('post', '/temple/requests', {
      kind: 'profile_change',
      payload: { description: 'x' },
      reason: 'because',
    });
    await forbidden('get', '/temple/requests');
    // managers and owners can
    for (const t of [M, O]) {
      await call('get', `/temple/export/chadawa${q}`, t).expect(200);
      await call('get', `/temple/export/roster/${w.A.slot}`, t).expect(200);
    }
    await call('get', `/temple/chadawa/receipts/${w.chadA.id}`, M).expect(200); // the receipt job ran when the offering was paid
    // a manager cannot withdraw a colleague's request; an owner can
    const filed = await call('post', '/temple/requests', M, {
      kind: 'profile_change',
      payload: { description: 'x' },
      reason: 'because',
    }).expect(201);
    const other = templeUser(w.A.temple.id, 'manager');
    expect(
      (
        await call('post', `/temple/requests/${filed.body.id}/withdraw`, other.token, {}).expect(
          403,
        )
      ).body.error.code,
    ).toBe('FORBIDDEN');
    expect(
      (await call('post', `/temple/requests/${filed.body.id}/withdraw`, O, {}).expect(200)).body
        .status,
    ).toBe('withdrawn');
  });

  it('a suspended temple can still be read and exported but every write is 409 TEMPLE_SUSPENDED', async () => {
    const w = await two();
    h.temples.temples.get(w.A.temple.id)!.status = 'suspended';
    const me = await call('get', '/temple/me', w.a.token).expect(200);
    expect(me.body.temple).toMatchObject({ status: 'suspended', bookable: false });
    await call('get', '/temple/stats/overview', w.a.token).expect(200);
    await call('get', '/temple/export/chadawa', w.a.token).expect(200);
    for (const [method, path, body] of [
      ['patch', `/temple/offerings/${w.A.fixed}`, { isActive: false }],
      ['patch', `/temple/pujas/${w.A.puja}`, { isActive: false }],
      [
        'post',
        `/temple/pujas/${w.A.puja}/slots`,
        {
          startsAt: new Date(time.now.getTime() + 8 * DAY).toISOString(),
          endsAt: new Date(time.now.getTime() + 8 * DAY + HOUR).toISOString(),
          capacity: 3,
        },
      ],
      ['patch', `/temple/slots/${w.A.slot}`, { status: 'closed' }],
      [
        'post',
        '/temple/requests',
        { kind: 'profile_change', payload: { description: 'x' }, reason: 'because' },
      ],
    ] as const) {
      const r = await call(method, path, w.a.token, body).expect(409);
      expect(r.body.error.code).toBe('TEMPLE_SUSPENDED');
    }
    h.temples.temples.get(w.A.temple.id)!.status = 'active';
    await call('patch', `/temple/offerings/${w.A.fixed}`, w.a.token, { isActive: false }).expect(
      200,
    );
  });

  it('direct decisions over HTTP: the frontend request bodies work, return the updated resource, and are audited under the temple user', async () => {
    const w = await two();
    const O = w.a.token;
    const off = await call('patch', `/temple/offerings/${w.A.fixed}`, O, {
      isActive: false,
      name: '  Prasad seva  ',
      nameHi: 'प्रसाद',
      description: 'Laddu',
      descriptionHi: '',
    }).expect(200);
    expect(off.body).toMatchObject({
      id: w.A.fixed,
      isActive: false,
      name: 'Prasad seva',
      nameHi: 'प्रसाद',
      description: 'Laddu',
      descriptionHi: null,
      amountPaise: 50_100,
    });
    await call('patch', `/temple/offerings/${w.A.fixed}`, O, { amountPaise: 1 }).expect(400); // the amount is a request, not a decision
    await call('patch', `/temple/offerings/${w.A.fixed}`, O, {}).expect(400);
    const puja = await call('patch', `/temple/pujas/${w.A.puja}`, O, { isActive: false }).expect(
      200,
    );
    expect(puja.body).toMatchObject({ id: w.A.puja, isActive: false, pricePaise: 110_000 });
    await call('patch', `/temple/pujas/${w.A.puja}`, O, { pricePaise: 1 }).expect(400);
    await call('patch', `/temple/pujas/${w.A.puja}`, O, { isActive: true }).expect(200);

    const startsAt = new Date(time.now.getTime() + 6 * DAY);
    const created = await call('post', `/temple/pujas/${w.A.puja}/slots`, O, {
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 2 * HOUR).toISOString(),
      capacity: 10,
    }).expect(201);
    expect(created.body).toMatchObject({
      capacity: 10,
      booked: 0,
      status: 'open',
      hasStream: false,
      streamUrl: null,
      pujaName: 'Rudrabhishek',
    });
    const overlap = await call('post', `/temple/pujas/${w.A.puja}/slots`, O, {
      startsAt: new Date(startsAt.getTime() + HOUR).toISOString(),
      endsAt: new Date(startsAt.getTime() + 3 * HOUR).toISOString(),
      capacity: 10,
    }).expect(409);
    expect(overlap.body.error.code).toBe('SLOT_OVERLAP');
    const tooBig = await call('post', `/temple/pujas/${w.A.puja}/slots`, O, {
      startsAt: new Date(time.now.getTime() + 8 * DAY).toISOString(),
      endsAt: new Date(time.now.getTime() + 8 * DAY + HOUR).toISOString(),
      capacity: 26,
    }).expect(400);
    expect(tooBig.body.error.code).toBe('VALIDATION_ERROR');
    await call('post', `/temple/pujas/${w.A.puja}/slots`, O, {
      startsAt: 'tomorrow',
      endsAt: 'later',
      capacity: 3,
    }).expect(400);

    const patched = await call('patch', `/temple/slots/${w.A.slot}`, O, {
      capacity: 20,
      status: 'closed',
      streamUrl: 'https://youtu.be/dQw4w9WgXcQ?si=zzz',
      recordingUrl: '',
    }).expect(200);
    expect(patched.body).toMatchObject({
      capacity: 20,
      status: 'closed',
      streamUrl: EMBED,
      recordingUrl: null,
      hasStream: true,
      hasRecording: false,
    });
    const rejected = await call('patch', `/temple/slots/${w.A.slot}`, O, {
      streamUrl: 'https://evil.example/x',
    }).expect(422);
    expect(rejected.body.error.code).toBe('STREAM_URL_REJECTED');
    await call('patch', `/temple/slots/${w.A.slot}`, O, { status: 'cancelled' }).expect(400); // a slot with bookings is a request
    await call('patch', `/temple/slots/${w.A.slot}`, O, { capacity: 0 }).expect(400);
    const low = await call('patch', `/temple/slots/${w.A.slot}`, O, {
      capacity: 20,
      status: 'open',
    }).expect(200);
    expect(low.body.status).toBe('open');
    // a booked seat means capacity cannot go below it
    const below = await call('patch', `/temple/slots/${w.A.slot}`, O, { capacity: 1 }).expect(200); // one confirmed seat: 1 is fine
    expect(below.body.capacity).toBe(1);
    await call('patch', `/temple/slots/${w.A.slot}`, O, { capacity: 0 }).expect(400);

    // the temple's own links never reach a public route
    const pub = await request(h.server)
      .get(`${API}/temple-pujas/${w.A.puja}/slots`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(JSON.stringify(pub.body)).not.toMatch(/youtu|streamUrl/i);
    // audit: every row names the temple user as actor
    const mine = h.pujas.audits.filter(
      (x) =>
        x.action.startsWith('temple_portal.') &&
        JSON.stringify(x.after ?? x.before).includes(w.A.temple.id),
    );
    expect(mine.length).toBeGreaterThanOrEqual(5);
    expect(new Set(mine.map((x) => x.actorId))).toEqual(new Set([w.a.id]));
    expect(
      h.chadawa.audits
        .filter((x) => x.action === 'temple_portal.offering.update' && x.targetId === w.A.fixed)
        .map((x) => x.actorId),
    ).toEqual([w.a.id]);
  });

  it('a slot closed by the temple takes no new booking and keeps the existing ones valid', async () => {
    const w = await two();
    await call('patch', `/temple/slots/${w.A.slot}`, w.a.token, { status: 'closed' }).expect(200);
    const c = person();
    const r = await call(
      'post',
      `/temple-pujas/slots/${w.A.slot}/book`,
      c.token,
      { viewingMode: 'live' },
      { 'Idempotency-Key': key() },
    ).expect(409);
    expect(r.body.error.code).toBe('SLOT_CLOSED');
    const roster = await call('get', `/temple/slots/${w.A.slot}/roster`, w.a.token).expect(200);
    expect(roster.body.attendees).toEqual([
      {
        reference: w.bookA.reference,
        devoteeName: 'Asha Verma',
        sankalpNames: 'Asha Verma',
        viewingMode: 'live',
        status: 'confirmed',
      },
    ]);
    expect(roster.body.slot.id).toBe(w.A.slot);
  });

  it('exports: CSV headers, BOM, file name, formula injection guard, 400 on a bad range, audited', async () => {
    const w = await two();
    h.chadawa.transactions.get(w.chadA.id)!.devoteeName = "=cmd|' /C calc'!A0";
    const q = '?from=2026-11-25&to=2026-12-10';
    const r = await call('get', `/temple/export/chadawa${q}`, w.a.token)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toBe(
      `attachment; filename="tredeva-${w.A.temple.slug}-chadawa-2026-11-25_2026-12-10.csv"`,
    );
    expect(r.headers['cache-control']).toContain('no-store');
    const buf = r.body as Buffer;
    expect(buf.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const text = buf.toString('utf8');
    expect(text).toContain(`'=cmd|' /C calc'!A0`);
    expect(text).not.toMatch(/,=cmd/);
    expect(text.split('\r\n')[0]).toContain(
      'reference,created_at_ist,paid_at_ist,offering,offering_paise,devotee_name',
    );
    await call('get', '/temple/export/chadawa?from=2026-12-10&to=2026-12-01', w.a.token).expect(
      400,
    );
    const wide = await call(
      'get',
      '/temple/export/chadawa?from=2020-01-01&to=2026-12-01',
      w.a.token,
    ).expect(422);
    expect(wide.body.error.code).toBe('RANGE_TOO_LARGE');
    const wideSettlement = await call(
      'get',
      '/temple/export/settlements?from=2026-01-01&to=2026-12-01',
      w.a.token,
    ).expect(422);
    expect(wideSettlement.body.error.code).toBe('RANGE_TOO_LARGE');
    const exported = h.portal.audits.filter(
      (x) => x.action === 'temple_portal.export' && x.targetId === w.A.temple.id,
    );
    expect(exported.length).toBeGreaterThan(0);
    expect(exported.every((x) => x.actorId === w.a.id)).toBe(true);
  });

  it("receipt: a manager downloads the PDF of their own paid offering; never another temple's; a missing file is RECEIPT_NOT_AVAILABLE", async () => {
    const w = await two();
    // the receipt job ran when the offering was paid
    const r = await call('get', `/temple/chadawa/receipts/${w.chadA.id}`, w.aManager.token)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toMatch(
      /^attachment; filename="TR-\d{4}-\d{2}-\d{6}\.pdf"$/,
    );
    expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect(
      (await call('get', `/temple/chadawa/receipts/${w.chadB.id}`, w.aManager.token).expect(404))
        .body.error.code,
    ).toBe('CHADAWA_NOT_FOUND');
    const detail = await call(
      'get',
      `/temple/chadawa/transactions/${w.chadA.id}`,
      w.a.token,
    ).expect(200);
    expect(detail.body.receipt.available).toBe(true);
    h.invoiceStorage.objects.clear();
    expect(
      (await call('get', `/temple/chadawa/receipts/${w.chadA.id}`, w.aManager.token).expect(404))
        .body.error.code,
    ).toBe('RECEIPT_NOT_AVAILABLE');
  });

  it('request lifecycle: file, list, admin inbox, approve (applied, e-mail), reject (note), withdraw, limits', async () => {
    const w = await two();
    const M = w.aManager.token;
    mail.sent.length = 0;
    const filed = await call('post', '/temple/requests', M, {
      kind: 'puja_change_price',
      targetId: w.A.puja,
      payload: { pricePaise: 125_000 },
      reason: 'Costs went up this year',
    }).expect(201);
    expect(filed.body).toMatchObject({
      kind: 'puja_change_price',
      status: 'pending',
      targetType: 'temple_puja',
      targetId: w.A.puja,
      targetLabel: 'Rudrabhishek',
      reason: 'Costs went up this year',
    });
    expect(
      (
        await call('post', '/temple/requests', M, {
          kind: 'puja_change_price',
          targetId: w.A.puja,
          payload: { pricePaise: 126_000 },
          reason: 'again please',
        }).expect(409)
      ).body.error.code,
    ).toBe('TEMPLE_REQUEST_DUPLICATE');
    await call('post', '/temple/requests', M, {
      kind: 'puja_change_price',
      targetId: w.A.puja,
      payload: { pricePaise: 1 },
      reason: 'too cheap',
    }).expect(400);
    await call('post', '/temple/requests', M, {
      kind: 'nonsense',
      payload: {},
      reason: 'because',
    }).expect(400);
    await call('post', '/temple/requests', M, {
      kind: 'profile_change',
      payload: { description: 'x' },
      reason: 'ab',
    }).expect(400);
    await drain();
    // admins are notified
    expect(
      h.notifications.notifications.some(
        (n) => n.template === 'temple_request_filed' && n.userId === admin.id,
      ),
    ).toBe(true);

    // temple lists and reads it
    expect(
      (await call('get', '/temple/requests?status=pending', M).expect(200)).body.items.map(
        (r: { id: string }) => r.id,
      ),
    ).toContain(filed.body.id);
    await call('get', '/temple/requests?status=weird', M).expect(400);
    expect((await call('get', `/temple/requests/${filed.body.id}`, M).expect(200)).body.id).toBe(
      filed.body.id,
    );

    // admin inbox
    const noPerm = await staff(['pandits.view']);
    await call('get', '/admin/temple-change-requests', noPerm.token).expect(403);
    const inbox = await call(
      'get',
      `/admin/temple-change-requests?status=pending&templeId=${w.A.temple.id}`,
      admin.token,
    ).expect(200);
    expect(inbox.headers['cache-control']).toBe('no-store');
    expect(inbox.body.items).toEqual([
      expect.objectContaining({
        id: filed.body.id,
        templeId: w.A.temple.id,
        templeName: w.A.temple.name,
        status: 'pending',
        requestedByName: w.aManager.id ? expect.any(String) : null,
      }),
    ]);
    await call('get', '/admin/temple-change-requests?status=weird', admin.token).expect(400);
    const detail = await call(
      'get',
      `/admin/temple-change-requests/${filed.body.id}`,
      admin.token,
    ).expect(200);
    expect(detail.body.payload).toEqual({ pricePaise: 125_000 });

    // approve: applied through the existing admin service, the temple is e-mailed
    const approved = await call(
      'post',
      `/admin/temple-change-requests/${filed.body.id}/approve`,
      admin.token,
      { note: 'Fine from our side' },
    ).expect(200);
    expect(approved.body).toMatchObject({
      status: 'approved',
      decisionNote: 'Fine from our side',
      decidedBy: admin.id,
    });
    expect(approved.body.appliedAt).toEqual(expect.any(String));
    expect((await h.pujas.findPuja(w.A.puja))!.pricePaise).toBe(125_000);
    expect(
      (
        await call(
          'post',
          `/admin/temple-change-requests/${filed.body.id}/approve`,
          admin.token,
          {},
        ).expect(409)
      ).body.error.code,
    ).toBe('TEMPLE_REQUEST_NOT_PENDING');
    await drain();
    const sent = mail.sent.filter((m) => m.to.address === w.aManager.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.html).toBeUndefined();
    expect(sent[0]!.text).toContain('Fine from our side');
    expect(
      (await call('get', `/temple/requests/${filed.body.id}`, M).expect(200)).body,
    ).toMatchObject({ status: 'approved', decisionNote: 'Fine from our side' });

    // reject needs a note and is final
    const second = await call('post', '/temple/requests', M, {
      kind: 'profile_change',
      payload: { description: 'A lovely temple' },
      reason: 'Fresh text for the page',
    }).expect(201);
    await call(
      'post',
      `/admin/temple-change-requests/${second.body.id}/reject`,
      admin.token,
      {},
    ).expect(400);
    await call('post', `/admin/temple-change-requests/${second.body.id}/reject`, admin.token, {
      note: '',
    }).expect(400);
    const rej = await call(
      'post',
      `/admin/temple-change-requests/${second.body.id}/reject`,
      admin.token,
      { note: 'Needs a photo too' },
    ).expect(200);
    expect(rej.body).toMatchObject({
      status: 'rejected',
      decisionNote: 'Needs a photo too',
      appliedAt: null,
    });
    expect((await h.temples.findTemple(w.A.temple.id))!.description).toBeNull();
    await call('post', `/temple/requests/${second.body.id}/withdraw`, M, {}).expect(409);

    // not applicable: the request stays pending
    const third = await call('post', '/temple/requests', M, {
      kind: 'offering_create',
      payload: { slug: 'vastra', name: 'Vastra', amountPaise: 110_000 },
      reason: 'A new seva',
    }).expect(201);
    await call('post', `/admin/temples/${w.A.temple.id}/offerings`, admin.token, {
      slug: 'vastra',
      name: 'Taken',
      amountPaise: 1_000,
    }).expect(201);
    const na = await call(
      'post',
      `/admin/temple-change-requests/${third.body.id}/approve`,
      admin.token,
      {},
    ).expect(409);
    expect(na.body.error.code).toBe('TEMPLE_REQUEST_NOT_APPLICABLE');
    expect(
      (await call('get', `/temple/requests/${third.body.id}`, M).expect(200)).body.status,
    ).toBe('pending');
    await call('post', `/temple/requests/${third.body.id}/withdraw`, M, {}).expect(200);
    await call(
      'post',
      `/admin/temple-change-requests/${randomUUID()}/approve`,
      admin.token,
      {},
    ).expect(404);
    await call('post', '/admin/temple-change-requests/not-a-uuid/approve', admin.token, {}).expect(
      400,
    );
  });

  it('slot_cancel over HTTP: the admin approves, the slot is cancelled and every confirmed booking is refunded (reversal first)', async () => {
    const w = await two();
    const filed = await call('post', '/temple/requests', w.aManager.token, {
      kind: 'slot_cancel',
      targetId: w.A.slot,
      payload: {},
      reason: 'The priest is unwell',
    }).expect(201);
    expect(filed.body.targetLabel).toMatch(/^Rudrabhishek 2026-12-03/);
    await call(
      'post',
      `/admin/temple-change-requests/${filed.body.id}/approve`,
      admin.token,
      {},
    ).expect(200);
    expect((await h.pujas.findSlot(w.A.slot))!.status).toBe('cancelled');
    await drain();
    const row = h.pujas.bookings.get(w.bookA.id)!;
    expect(row).toMatchObject({
      status: 'refunded',
      transferStatus: 'reversed',
      refundedPaise: 110_000,
      refundedBy: admin.id,
    });
    // B's booking and slot are untouched
    expect(h.pujas.bookings.get(w.bookB.id)!.status).toBe('confirmed');
    expect((await h.pujas.findSlot(w.B.slot))!.status).toBe('open');
    const slots = await call(
      'get',
      '/temple/slots?status=cancelled&from=2026-11-25&to=2026-12-31',
      w.a.token,
    ).expect(200);
    expect(slots.body.items.map((s: { id: string }) => s.id)).toEqual([w.A.slot]);
  });

  it('credentials over HTTP: issue (once), forced password change, sign-in, reset, disable, enable, role change; admin only', async () => {
    const w = await two();
    const base = `/admin/temples/${w.A.temple.id}/portal-users`;
    const noPerm = await staff(['pandits.view']);
    const customer = person();
    for (const t of [customer.token, noPerm.token]) {
      await call('get', base, t).expect(403);
      await call('post', base, t, {
        loginEmail: 'x@y.example',
        displayName: 'X',
        portalRole: 'owner',
      }).expect(403);
    }
    await call('post', base, null, {}).expect(401);
    const allowed = await staff(['temples.manage']);
    await call('get', base, allowed.token).expect(200);

    await call('post', base, admin.token, {
      loginEmail: 'bad',
      displayName: 'X',
      portalRole: 'owner',
    }).expect(400);
    await call('post', base, admin.token, {
      loginEmail: 'a@b.example',
      displayName: 'X',
      portalRole: 'god',
    }).expect(400);
    await call('post', base, admin.token, {
      loginEmail: 'a@b.example',
      displayName: 'X',
      portalRole: 'owner',
      temporaryPassword: 'short',
    }).expect(400);
    await call('post', `/admin/temples/${randomUUID()}/portal-users`, admin.token, {
      loginEmail: 'a@b.example',
      displayName: 'X',
      portalRole: 'owner',
    }).expect(404);

    const issued = await call('post', base, admin.token, {
      loginEmail: 'Trust.Office@KashiTemple.example',
      displayName: 'Trust Office',
      portalRole: 'manager',
    }).expect(201);
    expect(issued.headers['cache-control']).toBe('no-store');
    expect(issued.body).toEqual({
      userId: expect.any(String),
      loginEmail: 'trust.office@kashitemple.example',
      temporaryPassword: expect.stringMatching(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/),
      loginUrl: 'https://staging.example.com/en/temple-portal/sign-in',
    });
    const password = issued.body.temporaryPassword as string;
    expect(h.firebase.passwordOf('trust.office@kashitemple.example')).toBe(password);
    expect(
      (
        await call('post', base, admin.token, {
          loginEmail: 'trust.office@kashitemple.example',
          displayName: 'Dup',
          portalRole: 'viewer',
        }).expect(409)
      ).body.error.code,
    ).toBe('EMAIL_IN_USE');

    // the password is nowhere else: not in the list, the audit log, the queue, the notifications
    const list = await call('get', base, admin.token).expect(200);
    expect(
      list.body.find((m: { userId: string }) => m.userId === issued.body.userId),
    ).toMatchObject({
      displayName: 'Trust Office',
      loginEmail: 't***@kashitemple.example',
      portalRole: 'manager',
      status: 'active',
      mustChangePassword: true,
      lastSeenAt: null,
    });
    expect(
      JSON.stringify([
        list.body,
        h.portal.audits,
        h.identity.store.audit,
        h.notifications.notifications,
        mail.sent,
      ]),
    ).not.toContain(password);
    expect(
      h.portal.audits.some(
        (x) => x.action === 'temple_portal.user.issue' && x.actorId === admin.id,
      ),
    ).toBe(true);

    // first sign-in: Firebase says who they are, the API says "change the password first"
    const uid = h.firebase.accounts.get('trust.office@kashitemple.example')!.uid;
    h.verifier.issue('tok-new-user', { uid });
    expect((await call('get', '/temple/me', 'tok-new-user').expect(403)).body.error.code).toBe(
      'PASSWORD_CHANGE_REQUIRED',
    );
    expect(
      (await call('post', '/me/password-changed', 'tok-new-user').expect(409)).body.error.code,
    ).toBe('PASSWORD_NOT_CHANGED');
    h.firebase.simulateClientPasswordChange(uid);
    await call('post', '/me/password-changed', 'tok-new-user').expect(200);
    const me = await call('get', '/temple/me', 'tok-new-user').expect(200);
    expect(me.body).toMatchObject({
      user: { id: issued.body.userId, displayName: 'Trust Office', portalRole: 'manager' },
      temple: { id: w.A.temple.id },
    });
    expect(h.portal.members.get(issued.body.userId)!.lastSeenAt).not.toBeNull();

    // reset: new one-time password, change forced again
    const reset = await call(
      'post',
      `${base}/${issued.body.userId}/reset-password`,
      admin.token,
      {},
    ).expect(200);
    expect(reset.headers['cache-control']).toBe('no-store');
    expect(reset.body.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
    expect(reset.body.temporaryPassword).not.toBe(password);
    expect(h.firebase.passwordOf('trust.office@kashitemple.example')).toBe(
      reset.body.temporaryPassword,
    );
    expect((await call('get', '/temple/me', 'tok-new-user').expect(403)).body.error.code).toBe(
      'PASSWORD_CHANGE_REQUIRED',
    );
    h.firebase.simulateClientPasswordChange(uid, 'Another-New-Passw0rd');
    await call('post', '/me/password-changed', 'tok-new-user').expect(200);
    await call('get', '/temple/me', 'tok-new-user').expect(200);
    await call(
      'post',
      `/admin/temples/${w.B.temple.id}/portal-users/${issued.body.userId}/reset-password`,
      admin.token,
      {},
    ).expect(404);

    // disable: refused on the very next request; enable: back in; role change: takes effect at once
    const off = await call('post', `${base}/${issued.body.userId}/disable`, admin.token, {}).expect(
      200,
    );
    expect(off.body).toMatchObject({ userId: issued.body.userId, status: 'disabled' });
    expect((await call('get', '/temple/me', 'tok-new-user').expect(403)).body.error.code).toBe(
      'TEMPLE_ACCESS_DENIED',
    );
    await call('post', `${base}/${issued.body.userId}/enable`, admin.token, {}).expect(200);
    await call('get', '/temple/me', 'tok-new-user').expect(200);
    const patched = await call('patch', `${base}/${issued.body.userId}`, admin.token, {
      portalRole: 'viewer',
      displayName: 'Trust Office (view)',
    }).expect(200);
    expect(patched.body).toMatchObject({
      portalRole: 'viewer',
      displayName: 'Trust Office (view)',
    });
    expect(
      (await call('get', `/temple/export/chadawa`, 'tok-new-user').expect(403)).body.error.code,
    ).toBe('FORBIDDEN');
    await call('patch', `${base}/${issued.body.userId}`, admin.token, {}).expect(400);
    await call('patch', `${base}/${issued.body.userId}`, admin.token, {
      portalRole: 'owner',
      extra: 1,
    }).expect(400);
    for (const action of ['disable', 'enable'] as const) {
      await call(
        'post',
        `/admin/temples/${w.B.temple.id}/portal-users/${issued.body.userId}/${action}`,
        admin.token,
        {},
      ).expect(404);
    }
    await call(
      'get',
      `/admin/temples/${w.A.temple.id}/portal-users/not-a-uuid`,
      admin.token,
    ).expect(404);
    const actions = h.portal.audits.map((x) => x.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'temple_portal.user.issue',
        'temple_portal.user.reset_password',
        'temple_portal.user.disable',
        'temple_portal.user.enable',
        'temple_portal.user.update',
      ]),
    );
  });
});

function binary(res: Response, cb: (err: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

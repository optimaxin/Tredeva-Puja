import { randomUUID } from 'node:crypto';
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
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { FakePayoutProvider } from '../src/modules/payouts/provider/fake-payout.provider.js';
import { PAYOUT_PROVIDER } from '../src/modules/payouts/provider/payout-provider.js';
import { PAYOUTS_REPOSITORY } from '../src/modules/payouts/repositories/payouts.repository.js';
import { InMemoryPayoutsRepository } from '../src/modules/payouts/testing/in-memory.js';
import { PayoutsService } from '../src/modules/payouts/payouts.service.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';
import { type InlineQueue } from '../src/queue/inline-queue.js';
import { JOB_QUEUE } from '../src/queue/job-queue.js';
import { OutboxDrainer } from '../src/workers/outbox-drainer.js';

// Slice 9b over HTTP with production wiring (configureApp, guards, filters, idempotency, the real queue and the real worker
// handlers in-process). The gateway and the subscription provider are the in-process fakes; email and repositories are
// in-memory. Nothing here reaches Razorpay, ZeptoMail, Supabase or a database.

const API = '/api/v1';
const WEBHOOK = `${API}/webhooks/razorpay`;
const HOUR = 3_600_000;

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
  const provider = new FakePayoutProvider();
  const payoutsRepo = new InMemoryPayoutsRepository(bookingsRepo);
  payoutsRepo.now = () => new Date(time.now);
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
    .overrideProvider(PAYOUTS_REPOSITORY)
    .useValue(payoutsRepo)
    .overrideProvider(PAYOUT_PROVIDER)
    .useValue(provider)
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(time.now))
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(gateway)
    .overrideProvider(EMAIL_SENDER)
    .useValue(new RecordingEmailSender())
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
    bookingsRepo,
    payoutsRepo,
    payouts: moduleRef.get(PayoutsService, { strict: false }),
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Pandit payouts (e2e over HTTP, fake gateway)', () => {
  let h: Harness;
  let seq = 0;
  let admin: { token: string; id: string };
  let pandit: { token: string; id: string; panditId: string };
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
    pandit = { ...person(['pandit']), panditId: randomUUID() };
    h.payoutsRepo.panditByUser.set(pandit.id, pandit.panditId);
    h.payoutsRepo.pujaNames.set('puja-1', 'Satyanarayan Katha');
    h.payoutsRepo.seedBank(pandit.panditId, {
      accountNumberEnc: h.crypto.encrypt(PII_FIELDS.panditBankAccount, '50100123456789'),
    });
  });
  afterAll(async () => {
    await h.app.close();
  });

  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    token: string | null,
    body?: object,
  ) => {
    let req = request(h.server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    if (token) req = req.set(bearer(token));
    return body ? req.send(body) : req;
  };

  function person(roles: ('customer' | 'admin' | 'pandit')[] = ['customer']) {
    const uid = `pay-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Test Person',
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `p${seq}@example.com`),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `pay-staff-${++seq}`;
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

  const webhook = (event: string, payout: object, eventId: string) => {
    const body = Buffer.from(
      JSON.stringify({
        event,
        created_at: Math.floor(time.now.getTime() / 1000),
        payload: { payout: { entity: payout } },
      }),
    );
    return request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', h.gateway.signWebhook(body))
      .set('x-razorpay-event-id', eventId)
      .send(body.toString('utf8'));
  };

  function completedBooking(taxablePaise: number) {
    const id = randomUUID();
    h.bookingsRepo.bookings.set(id, {
      id,
      code: `TB-${id.slice(0, 6).toUpperCase()}`,
      pujaTypeId: 'puja-1',
      panditId: pandit.panditId,
      status: 'completed',
      completedAt: new Date(time.now),
      quote: { taxablePaise },
    } as never);
    return id;
  }

  it('is gated: pandit endpoints are pandit-only, admin endpoints need payouts.manage', async () => {
    const customer = person();
    await call('get', '/pandit/earnings', null).expect(401);
    await call('get', '/pandit/earnings', customer.token).expect(403);
    const none = await staff([]);
    const wrong = await staff(['library.manage']);
    for (const path of [
      '/admin/payouts/config',
      '/admin/payouts/batches',
      '/admin/payouts/ledger/balance',
    ]) {
      await call('get', path, null).expect(401);
      for (const t of [customer.token, none.token, wrong.token, pandit.token]) {
        await call('get', path, t).expect(403);
      }
    }
    await call('post', `/admin/payouts/batches/${randomUUID()}/approve`, wrong.token).expect(403);
  });

  it('validates ids, queries and bodies', async () => {
    const ok = await staff(['payouts.manage']);
    await call('get', '/admin/payouts/batches/not-a-uuid', ok.token).expect(400);
    await call('post', '/admin/payouts/batches/not-a-uuid/approve', ok.token).expect(400);
    await call('get', `/admin/payouts/batches/${randomUUID()}`, ok.token).expect(404);
    await call('post', `/admin/payouts/payouts/${randomUUID()}/retry`, ok.token).expect(404);
    await call('get', '/admin/payouts/payouts?status=bogus', ok.token).expect(400);
    await call('get', '/admin/payouts/ledger?cursor=%25%25', ok.token).expect(400);
    await call('put', '/admin/payouts/config', ok.token, {
      panditShareBps: 20_000,
      holdHours: 1,
      minPayoutPaise: 1,
    }).expect(400);
    await call('put', '/admin/payouts/config', ok.token, {
      panditShareBps: 7000,
      holdHours: 1,
      minPayoutPaise: 1,
      extra: 1,
    }).expect(400);
    await call('post', `/admin/payouts/deductions/${randomUUID()}/waive`, ok.token, {}).expect(400);
    await call('post', '/admin/payouts/batches', ok.token).expect(409); // NOTHING_TO_PAY
  });

  it('full lifecycle: complete -> hold -> draft -> approve -> send -> webhook (deduped) -> paid, ledger balanced', async () => {
    const ok = await staff(['payouts.manage']);
    // config starts as the placeholder
    const cfg = await call('get', '/admin/payouts/config', ok.token).expect(200);
    expect(cfg.body).toMatchObject({
      isPlaceholder: true,
      active: { data: { panditShareBps: 7500, holdHours: 48 } },
    });

    const b = completedBooking(200_000);
    await h.payouts.createEarning(b);
    let mine = await call('get', '/pandit/earnings', pandit.token).expect(200);
    expect(mine.headers['cache-control']).toContain('no-store');
    expect(mine.body).toMatchObject({
      pendingPaise: 150_000,
      paidPaise: 0,
      deductionsOpenPaise: 0,
    });
    expect(mine.body.items[0]).toMatchObject({
      pujaName: 'Satyanarayan Katha',
      amountPaise: 150_000,
      status: 'held',
    });
    expect(JSON.stringify(mine.body)).not.toMatch(/customer|phone|email|address/i);

    // before the hold elapses nothing can be batched
    await call('post', '/admin/payouts/batches', ok.token).expect(409);
    time.now = new Date(time.now.getTime() + 49 * HOUR);
    await h.payouts.reconcile();

    const built = await call('post', '/admin/payouts/batches', ok.token).expect(201);
    expect(built.body).toMatchObject({ status: 'draft', payoutCount: 1, totalNetPaise: 150_000 });
    const payoutId = built.body.payouts[0].id as string;
    // a draft sends nothing
    await drain();
    expect(h.provider.calls).toBe(0);

    const approved = await call(
      'post',
      `/admin/payouts/batches/${built.body.id}/approve`,
      ok.token,
    ).expect(200);
    expect(approved.body.status).toBe('approved');
    await call('post', `/admin/payouts/batches/${built.body.id}/approve`, ok.token).expect(409);
    await call('post', `/admin/payouts/batches/${built.body.id}/cancel`, ok.token, {}).expect(409);
    expect(h.payoutsRepo.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['payouts.batch.approve']),
    );

    await drain(); // payout.send job
    expect(h.provider.creations).toBe(1);
    const row = await call(
      'get',
      `/admin/payouts/payouts?batchId=${built.body.id}`,
      ok.token,
    ).expect(200);
    expect(row.body.items[0]).toMatchObject({ id: payoutId, status: 'queued', provider: 'fake' });
    const providerId = row.body.items[0].providerPayoutId as string;

    // a forged webhook is rejected, a signed one applies, a redelivery is a duplicate
    await request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set('x-razorpay-signature', 'deadbeef')
      .set('Content-Type', 'application/json')
      .send('{"event":"payout.processed"}')
      .expect(400);
    const entity = {
      id: providerId,
      reference_id: payoutId,
      status: 'processed',
      utr: 'UTR777',
      amount: 150_000,
    };
    const first = await webhook('payout.processed', entity, 'evt_payout_1').expect(200);
    expect(first.body).toEqual({ status: 'accepted' });
    await idle();
    const dup = await webhook('payout.processed', entity, 'evt_payout_1').expect(200);
    expect(dup.body).toEqual({ status: 'duplicate' });
    await idle();
    // a different event id with the same content is also a no-op for money
    await webhook('payout.processed', entity, 'evt_payout_2').expect(200);
    await idle();

    const after = await call('get', `/admin/payouts/batches/${built.body.id}`, ok.token).expect(
      200,
    );
    expect(after.body).toMatchObject({ status: 'completed' });
    expect(after.body.payouts[0]).toMatchObject({
      status: 'processed',
      utr: 'UTR777',
      ledgered: true,
    });
    mine = await call('get', '/pandit/earnings', pandit.token).expect(200);
    expect(mine.body).toMatchObject({ pendingPaise: 0, paidPaise: 150_000 });
    const mp = await call('get', '/pandit/earnings/payouts', pandit.token).expect(200);
    expect(mp.body.items[0]).toMatchObject({
      netPaise: 150_000,
      status: 'processed',
      utr: 'UTR777',
    });

    const bal = await call('get', '/admin/payouts/ledger/balance', ok.token).expect(200);
    expect(bal.body.balanced).toBe(true);
    const led = await call('get', `/admin/payouts/ledger?refId=${payoutId}`, ok.token).expect(200);
    expect(led.body.items.length).toBeGreaterThan(0);
    expect(led.body.items.length).toBe(2);
    const one = await call('get', '/admin/payouts/ledger?limit=1', ok.token).expect(200);
    expect(one.body.nextCursor).not.toBeNull();
    await call(
      'get',
      `/admin/payouts/ledger?limit=1&cursor=${one.body.nextCursor}`,
      ok.token,
    ).expect(200);
  });

  it('deductions: listed, waived with a reason (audited), and netted into the next batch', async () => {
    const ok = await staff(['payouts.manage']);
    const keep = await h.payouts.createDeduction({
      panditId: pandit.panditId,
      amountPaise: 20_000,
      reason: 'penalty',
      refType: 'penalty',
      refId: 'pen-http-1',
    });
    const gone = await h.payouts.createDeduction({
      panditId: pandit.panditId,
      amountPaise: 99_000,
      reason: 'penalty',
      refType: 'penalty',
      refId: 'pen-http-2',
    });
    expect([keep.applied, gone.applied]).toEqual([true, true]);
    const list = await call('get', '/admin/payouts/deductions?status=open', ok.token).expect(200);
    const toWaive = list.body.items.find((d: { refId: string }) => d.refId === 'pen-http-2');
    await call('post', `/admin/payouts/deductions/${toWaive.id}/waive`, ok.token, {
      reason: 'appeal accepted',
    }).expect(200);
    await call('post', `/admin/payouts/deductions/${toWaive.id}/waive`, ok.token, {
      reason: 'again',
    }).expect(409);

    const b = completedBooking(100_000);
    await h.payouts.createEarning(b);
    time.now = new Date(time.now.getTime() + 49 * HOUR);
    await h.payouts.reconcile();
    const mineBefore = await call('get', '/pandit/earnings', pandit.token).expect(200);
    expect(mineBefore.body.deductionsOpenPaise).toBe(20_000);
    const built = await call('post', '/admin/payouts/batches', ok.token).expect(201);
    expect(built.body.payouts[0]).toMatchObject({
      grossPaise: 75_000,
      deductedPaise: 20_000,
      netPaise: 55_000,
    });
    await call('post', `/admin/payouts/batches/${built.body.id}/cancel`, ok.token, {
      reason: 'test cancel',
    }).expect(200);
    const earnings = await call('get', '/admin/payouts/earnings?status=payable', ok.token).expect(
      200,
    );
    expect(earnings.body.items).toHaveLength(1);
    const after = await call('get', '/pandit/earnings', pandit.token).expect(200);
    expect(after.body.deductionsOpenPaise).toBe(20_000);
  });

  it('config: saving creates a new version and clears the placeholder flag', async () => {
    const ok = await staff(['payouts.manage']);
    const put = await call('put', '/admin/payouts/config', ok.token, {
      panditShareBps: 7000,
      holdHours: 24,
      minPayoutPaise: 20_000,
      note: 'agreed with finance',
    }).expect(200);
    expect(put.body).toMatchObject({
      version: 2,
      isPlaceholder: false,
      data: { panditShareBps: 7000 },
    });
    const cfg = await call('get', '/admin/payouts/config', ok.token).expect(200);
    expect(cfg.body.isPlaceholder).toBe(false);
    expect(cfg.body.versions).toHaveLength(2);
  });
});

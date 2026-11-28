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
import { PAYMENT_PROVIDER } from '../src/modules/bookings/payments/payment-provider.js';
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { SLUG, START } from '../src/modules/bookings/testing/kit.js';
import {
  RazorpayStub,
  STUB_KEY_ID,
  STUB_KEY_SECRET,
  STUB_WEBHOOK_SECRET,
} from '../src/modules/bookings/testing/razorpay-stub.js';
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
import { OutboxDrainer } from '../src/workers/outbox-drainer.js';

// Slice 5c over HTTP with production wiring (configureApp, guards, filters, idempotency, the real queue and worker
// handlers in-process). The REAL RazorpayProvider talks to a local HTTP stub of Razorpay; email and invoice storage are
// in-memory. Nothing here reaches Razorpay, ZeptoMail or Supabase.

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
const time = { now: new Date(START) };
const mail = new RecordingEmailSender();
const invoiceStorage = new InMemoryInvoiceStorage();

async function boot() {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    PAYMENTS_PROVIDER: 'razorpay',
    RAZORPAY_KEY_ID: STUB_KEY_ID,
    RAZORPAY_KEY_SECRET: STUB_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: STUB_WEBHOOK_SECRET,
    SELLER_LEGAL_NAME: 'Tredeva Test Pvt Ltd',
    SELLER_GSTIN: '29ABCDE1234F1Z5',
    SELLER_ADDRESS: '1 Test Street, Bengaluru',
    SELLER_STATE: 'Karnataka',
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const repo = new InMemoryBookingsRepository();
  repo.clock = () => new Date(time.now);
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
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(time.now))
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(stub.provider())
    .overrideProvider(EMAIL_SENDER)
    .useValue(mail)
    .overrideProvider(INVOICE_STORAGE)
    .useValue(invoiceStorage)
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
    repo,
    catalog,
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

interface Detail {
  status: string;
  events: { event: string; reason: string | null }[];
  refunds: unknown[];
  payment: unknown;
  creditNotes: {
    id: string;
    number: string;
    amountPaise: number;
    issuedAt: string;
    available: boolean;
  }[];
}

let ip = 0;
const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `refund-e2e-key-${++keySeq}`;
const MIN = 60_000;

describe('Refunds, invoices and reconciliation (e2e, Razorpay stub over HTTP)', () => {
  let h: Harness;
  let seq = 0;
  let pujaId: string;
  let day = 2;
  const idle = () => h.app.get<InlineQueue>(JOB_QUEUE).idle();
  const drain = async () => {
    // A job may enqueue the next outbox row (refund -> email, invoice -> email): a few rounds reach quiescence.
    for (let i = 0; i < 4; i++) {
      await h.app.get(OutboxDrainer, { strict: false }).tick();
      await idle();
    }
  };

  beforeAll(async () => {
    await stub.start();
    h = await boot();
    pujaId = h.catalog.seedPuja(
      { slug: SLUG, nameEn: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
      { modes: [{ mode: 'offline', durationMinutes: 120, basePricePaise: 100_000 }] },
    ).id;
    h.repo.seedPandit({ specializations: [SLUG] });
    admin = person(['customer', 'admin']);
  });
  afterAll(async () => {
    await h.app.close();
    await stub.stop();
  });
  beforeEach(() => {
    time.now = new Date(START);
    stub.refundStatus = 'pending';
    mail.sent.length = 0;
  });

  const call = (
    method: 'get' | 'post' | 'put',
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
    const uid = `ref-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Asha Verma',
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `asha${seq}@example.com`),
    });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  let admin: { token: string; id: string };

  async function staff(permissions: string[]) {
    const uid = `ref-staff-${++seq}`;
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

  /** A customer whose booking is paid through the stub (checkout callback) and confirmed. */
  async function paid() {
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
    const slot = `2026-12-${String(++day).padStart(2, '0')}T04:30:00.000Z`;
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
    const { payment, signature } = stub.pay(order.body.orderId, {
      created_at: Math.floor(time.now.getTime() / 1000) + 60,
    });
    await call('post', '/payments/verify', c.token, {
      bookingId: booking.body.id,
      razorpayOrderId: order.body.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    }).expect(200);
    return { c, bookingId: booking.body.id as string, code: booking.body.code as string, payment };
  }

  const detail = async (c: { token: string }, id: string): Promise<Detail> =>
    (await call('get', `/bookings/${id}`, c.token).expect(200)).body as Detail;
  const hook = (w: ReturnType<RazorpayStub['webhook']>) =>
    request(h.server)
      .post(WEBHOOK)
      .set('X-Forwarded-For', freshIp())
      .set(w.headers)
      .send(w.body.toString('utf8'));
  const setThreshold = (paise: number) =>
    call('get', '/admin/pricing/refund-policy', admin.token).then(async (cur) => {
      await call('put', '/admin/pricing/refund-policy', admin.token, {
        data: { ...cur.body.active.data, adminApprovalAbovePaise: paise },
        confirmedByBusiness: true,
      }).expect(200);
    });

  it('cancel -> refund recorded -> worker calls the gateway -> refund.processed webhook -> booking refunded, customer emailed', async () => {
    const { c, bookingId, code, payment } = await paid();
    const cancelled = await call('post', `/bookings/${bookingId}/cancel`, c.token, {
      reason: 'plans changed',
    }).expect(200);
    expect(cancelled.body.refundPreview).toMatchObject({
      amountPaise: 100_000,
      requiresApproval: false,
    });
    expect(cancelled.body.booking).toMatchObject({
      status: 'cancelled',
      refunds: [{ amountPaise: 100_000, status: 'requested' }],
    });
    // The request itself never called the gateway.
    expect(stub.refunds.size).toBe(0);

    await drain();
    const refundRequest = stub.requests.filter((r) => r.path.endsWith('/refund')).at(-1)!;
    const stored = [...h.repo.refundRows.values()].find((r) => r.bookingId === bookingId)!;
    expect(refundRequest.idempotency).toBe(stored.id);
    expect(stored).toMatchObject({
      status: 'processing',
      providerRefundId: expect.stringMatching(/^rfnd_/),
    });
    expect((await detail(c, bookingId)).status).toBe('cancelled');

    const processed = stub.webhook('refund.processed', {
      refund: {
        id: stored.providerRefundId!,
        payment_id: payment.id,
        amount: 100_000,
        status: 'processed',
      },
    });
    expect((await hook(processed)).status).toBe(200);
    await idle();
    const after = await detail(c, bookingId);
    expect(after).toMatchObject({
      status: 'refunded',
      refunds: [{ amountPaise: 100_000, status: 'processed' }],
      payment: { status: 'refunded' },
    });
    expect(after.events.map((e: { event: string }) => e.event)).toEqual(
      expect.arrayContaining(['payment_captured', 'cancel', 'refund_completed']),
    );

    // The same webhook delivered again (and a re-sent one with a new id) change nothing.
    expect((await hook(processed)).body).toEqual({ status: 'duplicate' });
    await hook(
      stub.webhook('refund.processed', {
        refund: { id: stored.providerRefundId!, payment_id: payment.id, amount: 100_000 },
      }),
    );
    await idle();
    expect(
      (await detail(c, bookingId)).events.filter(
        (e: { event: string }) => e.event === 'refund_completed',
      ),
    ).toHaveLength(1);

    await drain();
    expect(mail.sent.map((m) => m.subject)).toContain(`Refund processed: ${code}`);
  });

  it('a gateway that refunds instantly completes the flow without any webhook', async () => {
    stub.refundStatus = 'processed';
    const { c, bookingId } = await paid();
    await call('post', `/bookings/${bookingId}/cancel`, c.token, { reason: 'x' }).expect(200);
    await drain();
    expect((await detail(c, bookingId)).status).toBe('refunded');
  });

  it('a refund above the threshold waits for an admin with bookings.refund; approving executes it', async () => {
    await setThreshold(50_000);
    const { c, bookingId, code, payment } = await paid();
    await call('post', `/bookings/${bookingId}/cancel`, c.token, { reason: 'x' }).expect(200);
    const sentBefore = stub.refunds.size;
    await drain();
    expect(stub.refunds.size).toBe(sentBefore); // nothing is sent before approval
    expect((await detail(c, bookingId)).refunds).toMatchObject([{ status: 'pending_approval' }]);

    // access control
    expect((await call('get', '/admin/refunds?status=pending_approval', null)).status).toBe(401);
    expect((await call('get', '/admin/refunds?status=pending_approval', c.token)).status).toBe(403);
    const manager = await staff(['bookings.manage']);
    expect((await call('get', '/admin/refunds', manager.token)).status).toBe(403);
    const refunder = await staff(['bookings.refund']);

    const list = await call('get', '/admin/refunds?status=pending_approval', refunder.token).expect(
      200,
    );
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body).toEqual({ items: expect.any(Array), nextCursor: null });
    const item = list.body.items.find((i: { bookingCode: string }) => i.bookingCode === code);
    expect(item).toMatchObject({
      bookingId,
      amountPaise: 100_000,
      status: 'pending_approval',
      reason: expect.stringContaining('Cancelled by customer'),
      policySnapshot: { rule: 'before_assignment', requiresApproval: true },
      createdAt: expect.any(String),
    });

    expect(
      (await call('post', `/admin/refunds/not-a-uuid/approve`, refunder.token, {})).status,
    ).toBe(400);
    expect((await call('post', `/admin/refunds/${item.id}/approve`, c.token, {})).status).toBe(403);
    const approved = await call(
      'post',
      `/admin/refunds/${item.id}/approve`,
      refunder.token,
      {},
    ).expect(200);
    expect(approved.body).toMatchObject({ id: item.id, status: 'approved', bookingCode: code });
    expect(
      h.repo.audits.some((a) => a.action === 'refunds.approve' && a.targetId === item.id),
    ).toBe(true);
    // A second approval is refused.
    const again = await call(
      'post',
      `/admin/refunds/${item.id}/approve`,
      refunder.token,
      {},
    ).expect(409);
    expect(again.body.error.code).toBe('REFUND_NOT_PENDING');

    await drain();
    const row = h.repo.refundRows.get(item.id)!;
    expect(row).toMatchObject({ status: 'processing', approvedBy: expect.any(String) });
    await hook(
      stub.webhook('refund.processed', {
        refund: { id: row.providerRefundId!, payment_id: payment.id, amount: 100_000 },
      }),
    );
    await idle();
    expect((await detail(c, bookingId)).status).toBe('refunded');
    await setThreshold(500_000);
  });

  it('reject keeps the booking cancelled, notes it in the timeline and never reaches the gateway', async () => {
    await setThreshold(50_000);
    const { c, bookingId } = await paid();
    await call('post', `/bookings/${bookingId}/cancel`, c.token, { reason: 'x' }).expect(200);
    const refunder = await staff(['bookings.refund']);
    const [item] = (
      await call('get', '/admin/refunds?status=pending_approval', refunder.token).expect(200)
    ).body.items.filter((i: { bookingId: string }) => i.bookingId === bookingId);
    expect(
      (await call('post', `/admin/refunds/${item.id}/reject`, refunder.token, {})).status,
    ).toBe(400); // reason required
    const sent = stub.refunds.size;
    const rejected = await call('post', `/admin/refunds/${item.id}/reject`, refunder.token, {
      reason: 'not eligible',
    }).expect(200);
    expect(rejected.body).toMatchObject({ status: 'rejected' });
    await drain();
    expect(stub.refunds.size).toBe(sent);
    const after = await detail(c, bookingId);
    expect(after).toMatchObject({ status: 'cancelled', refunds: [{ status: 'rejected' }] });
    // The staff-typed rejection reason is not shown to the customer (review fix L11).
    expect(after.events.at(-1)).toMatchObject({ event: 'refund_rejected', reason: null });
    expect(JSON.stringify(after)).not.toContain('not eligible');
    await setThreshold(500_000);
  });

  it('manual refund: needs bookings.refund, is capped, validated, audited and executed', async () => {
    const { c, bookingId, payment } = await paid();
    const body = { amountPaise: 20_000, reason: 'Pandit arrived late' };
    expect((await call('post', `/admin/bookings/${bookingId}/refund`, c.token, body)).status).toBe(
      403,
    );
    const manager = await staff(['bookings.manage']);
    expect(
      (await call('post', `/admin/bookings/${bookingId}/refund`, manager.token, body)).status,
    ).toBe(403);
    const refunder = await staff(['bookings.refund']);
    expect(
      (
        await call('post', `/admin/bookings/${bookingId}/refund`, refunder.token, {
          amountPaise: 0,
          reason: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('post', `/admin/bookings/${bookingId}/refund`, refunder.token, {
          amountPaise: 10,
          reason: '',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('post', `/admin/bookings/${bookingId}/refund`, refunder.token, {
          ...body,
          extra: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          'post',
          '/admin/bookings/00000000-0000-4000-8000-000000000999/refund',
          refunder.token,
          body,
        )
      ).status,
    ).toBe(404);

    const created = await call(
      'post',
      `/admin/bookings/${bookingId}/refund`,
      refunder.token,
      body,
    ).expect(201);
    expect(created.body).toMatchObject({
      bookingId,
      amountPaise: 20_000,
      status: 'requested',
      reason: 'Pandit arrived late',
    });
    const tooMuch = await call('post', `/admin/bookings/${bookingId}/refund`, refunder.token, {
      amountPaise: 80_001,
      reason: 'x',
    }).expect(409);
    expect(tooMuch.body.error.code).toBe('REFUND_EXCEEDS_CAPTURED');
    expect(h.repo.audits.some((a) => a.action === 'refunds.manual_create')).toBe(true);

    await drain();
    const row = h.repo.refundRows.get(created.body.id)!;
    await hook(
      stub.webhook('refund.processed', {
        refund: { id: row.providerRefundId!, payment_id: payment.id, amount: 20_000 },
      }),
    );
    await idle();
    expect(await detail(c, bookingId)).toMatchObject({
      status: 'confirmed',
      payment: { status: 'partially_refunded' },
    });
  });

  it('the gateway refusing a refund ends as a visible failed refund', async () => {
    const { c, bookingId } = await paid();
    stub.failNext = { status: 400, count: 1 };
    await call('post', `/bookings/${bookingId}/cancel`, c.token, { reason: 'x' }).expect(200);
    await drain();
    const refunder = await staff(['bookings.refund']);
    const failed = await call('get', '/admin/refunds?status=failed', refunder.token).expect(200);
    expect(failed.body.items.some((i: { bookingId: string }) => i.bookingId === bookingId)).toBe(
      true,
    );
    expect((await detail(c, bookingId)).status).toBe('cancelled');
  });

  it('GET /bookings/refund-policy is public, cacheable and customer-safe', async () => {
    const res = await request(h.server)
      .get(`${API}/bookings/refund-policy`)
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    expect(res.headers['cache-control']).toMatch(/public/);
    expect(res.headers['cache-control']).not.toMatch(/no-store/);
    expect(res.body).toEqual({
      freeCancelHoursBefore: 24,
      beforeAssignmentBps: 10_000,
      afterAssignmentBps: expect.any(Number),
      afterDispatchBps: expect.any(Number),
      afterStartBps: 0,
      isPlaceholder: expect.any(Boolean),
    });
    expect(res.body).not.toHaveProperty('adminApprovalAbovePaise');
    // ...and it does not swallow the :id route.
    expect((await call('get', '/bookings/not-a-uuid', person().token)).status).toBe(400);
  });

  it('invoice: generated after payment, emailed, and streamed to the owner only', async () => {
    const { c, bookingId, code } = await paid();
    expect((await call('get', `/bookings/${bookingId}/invoice`, c.token)).status).toBe(404);
    expect(await detail(c, bookingId)).toMatchObject({ invoiceAvailable: false, invoiceUrl: null });

    await drain();
    const d = await detail(c, bookingId);
    expect(d).toMatchObject({
      invoiceAvailable: true,
      invoiceUrl: `/bookings/${bookingId}/invoice`,
    });
    const pdf = await call('get', `/bookings/${bookingId}/invoice`, c.token)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.headers['cache-control']).toBe('private, no-store');
    expect(pdf.headers['content-disposition']).toMatch(
      /attachment; filename="TP-2026-27-\d{6}\.pdf"/,
    );
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    expect((await call('get', `/bookings/${bookingId}/invoice`, person().token)).status).toBe(404);
    expect((await call('get', `/bookings/${bookingId}/invoice`, null)).status).toBe(401);
    expect((await call('get', `/bookings/${bookingId}/invoice`, admin.token)).status).toBe(404); // not the owner

    const subjects = mail.sent.map((m) => m.subject);
    expect(subjects).toContain(`Booking confirmed: ${code}`);
    expect(subjects.some((s) => s.startsWith('Your invoice TP/2026-27/'))).toBe(true);
    expect(mail.sent.find((m) => m.attachments?.length)!.attachments![0]!.contentType).toBe(
      'application/pdf',
    );
  });

  const pdfOf = (token: string | null, path: string) =>
    call('get', path, token)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  it('credit note: a refund that reaches processed on an invoiced booking yields one numbered credit note, emailed and downloadable by the owner only', async () => {
    const { c, bookingId, code, payment } = await paid();
    await drain(); // invoice issued
    expect((await detail(c, bookingId)).creditNotes).toEqual([]);

    await call('post', `/bookings/${bookingId}/cancel`, c.token, {
      reason: 'plans changed',
    }).expect(200);
    await drain();
    const refund = [...h.repo.refundRows.values()].find((r) => r.bookingId === bookingId)!;
    // Still only "processing": no credit note before the refund is processed.
    expect((await detail(c, bookingId)).creditNotes).toEqual([]);

    await hook(
      stub.webhook('refund.processed', {
        refund: { id: refund.providerRefundId!, payment_id: payment.id, amount: 100_000 },
      }),
    );
    await idle();
    await drain();

    const after = await detail(c, bookingId);
    expect(after.status).toBe('refunded');
    expect(after.creditNotes).toEqual([
      {
        id: expect.any(String),
        number: expect.stringMatching(/^TPCN\/2026-27\/\d{6}$/),
        amountPaise: 100_000,
        issuedAt: expect.any(String),
        available: true,
      },
    ]);
    const note = after.creditNotes[0]!;
    const path = `/bookings/${bookingId}/credit-notes/${note.id}`;
    const pdf = await pdfOf(c.token, path).expect(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.headers['cache-control']).toBe('private, no-store');
    expect(pdf.headers['content-disposition']).toBe(
      `attachment; filename="${note.number.replaceAll('/', '-')}.pdf"`,
    );
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // Owner only: other customers, staff who are not the owner and anonymous callers get nothing.
    expect((await call('get', path, null)).status).toBe(401);
    const stranger = await call('get', path, person().token);
    expect(stranger.status).toBe(404);
    expect(stranger.body.error.code).toBe('BOOKING_NOT_FOUND');
    expect((await call('get', path, admin.token)).status).toBe(404);
    const unknown = await call(
      'get',
      `/bookings/${bookingId}/credit-notes/00000000-0000-4000-8000-000000000999`,
      c.token,
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('CREDIT_NOTE_NOT_AVAILABLE');
    expect(
      (await call('get', `/bookings/${bookingId}/credit-notes/not-a-uuid`, c.token)).status,
    ).toBe(400);

    expect(mail.sent.map((m) => m.subject)).toContain(`Your credit note ${note.number}`);
    const sent = mail.sent.find((m) => m.subject === `Your credit note ${note.number}`)!;
    expect(sent.attachments![0]!.contentType).toBe('application/pdf');
    expect(sent.text).toContain(code);

    // A replayed webhook or a second drain issues nothing more.
    await drain();
    expect(
      [...h.repo.creditNoteRows.values()].filter((n) => n.bookingId === bookingId),
    ).toHaveLength(1);
  });

  it('credit note: two partial refunds give two notes (numbers ascending) that sum to what was refunded', async () => {
    const { c, bookingId, payment } = await paid();
    await drain();
    const refunder = await staff(['bookings.refund']);
    for (const [i, amount] of [30_000, 20_000].entries()) {
      const made = await call(
        'post',
        `/admin/bookings/${bookingId}/refund`,
        refunder.token,
        { amountPaise: amount, reason: `quality ${i}` },
        { 'Idempotency-Key': key() },
      ).expect(201);
      await drain();
      const row = h.repo.refundRows.get(made.body.id)!;
      await hook(
        stub.webhook('refund.processed', {
          refund: { id: row.providerRefundId!, payment_id: payment.id, amount },
        }),
      );
      await idle();
      await drain();
    }
    const view = await detail(c, bookingId);
    expect(view.creditNotes.map((n) => n.amountPaise)).toEqual([30_000, 20_000]);
    const [first, second] = view.creditNotes.map((n) => n.number);
    expect(first! < second!).toBe(true);
    const notes = [...h.repo.creditNoteRows.values()].filter((n) => n.bookingId === bookingId);
    expect(notes.reduce((sum, n) => sum + n.taxablePaise + n.gstPaise, 0)).toBe(50_000);
    expect(notes.every((n) => n.supply === 'intra' && n.igstPaise === 0)).toBe(true);
  });

  it('reconciliation: a clean run after the flows is empty; a payment the webhook missed is repaired and a second run is clean', async () => {
    const manager = await staff(['bookings.manage']);
    expect((await call('post', '/admin/reconciliation/run', person().token)).status).toBe(403);
    expect((await call('post', '/admin/reconciliation/run', null)).status).toBe(401);
    expect((await call('get', '/admin/reconciliation/runs', person().token)).status).toBe(403);

    time.now = new Date(time.now.getTime() + 30 * MIN);
    const first = await call('post', '/admin/reconciliation/run', manager.token).expect(200);
    // Everything that happened above was settled the normal way, except what earlier tests left deliberately
    // unresolved (the refused refund), which is not payment drift.
    expect(first.body).toMatchObject({ finishedAt: expect.any(String), autoFixed: 0 });
    expect(
      first.body.mismatches.filter((m: { kind: string }) => m.kind !== 'refund_state_mismatch'),
    ).toEqual([]);

    // A customer pays at the gateway but neither the callback nor the webhook ever reach us.
    const c = person();
    const address = await call('post', '/me/addresses', c.token, {
      label: 'Home',
      line1: '1 Lake Road',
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
        scheduledFor: `2026-12-${String(++day).padStart(2, '0')}T04:30:00.000Z`,
        addressId: address.body.id,
        language: 'hi',
      },
      { 'Idempotency-Key': key() },
    ).expect(201);
    const order = await call('post', `/bookings/${booking.body.id}/pay`, c.token, undefined, {
      'Idempotency-Key': key(),
    }).expect(200);
    stub.pay(order.body.orderId, { created_at: Math.floor(time.now.getTime() / 1000) - 60 });
    expect((await detail(c, booking.body.id)).status).toBe('payment_pending');

    const fixed = await call('post', '/admin/reconciliation/run', manager.token).expect(200);
    expect(fixed.body.autoFixed).toBe(1);
    expect(
      fixed.body.mismatches.filter((m: { kind: string }) => m.kind !== 'refund_state_mismatch'),
    ).toEqual([]);
    expect((await detail(c, booking.body.id)).status).toBe('confirmed');

    const clean = await call('post', '/admin/reconciliation/run', manager.token).expect(200);
    expect(clean.body.autoFixed).toBe(0);
    expect(
      clean.body.mismatches.filter((m: { kind: string }) => m.kind !== 'refund_state_mismatch'),
    ).toEqual([]);

    const runs = await call('get', '/admin/reconciliation/runs?limit=2', manager.token).expect(200);
    expect(runs.headers['cache-control']).toBe('no-store');
    expect(runs.body.items).toHaveLength(2);
    expect(runs.body.items[0]).toMatchObject({ id: clean.body.id, autoFixed: null });
    expect((await call('get', '/admin/reconciliation/runs?limit=0', manager.token)).status).toBe(
      400,
    );
    expect(h.identity.store.audit.some((a) => a.action === 'reconciliation.run')).toBe(true);
  });
});

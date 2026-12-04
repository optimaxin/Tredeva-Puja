import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { IDEMPOTENCY_STORE } from '../src/common/idempotency/idempotency.interceptor.js';
import { IdempotencyStore, type KeyValueBackend } from '../src/common/idempotency/idempotency.store.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { BOOKING_CLOCK } from '../src/modules/bookings/clock.js';
import { EMAIL_SENDER, RecordingEmailSender } from '../src/modules/bookings/email/email-sender.js';
import { INVOICE_STORAGE, InMemoryInvoiceStorage } from '../src/modules/bookings/invoices/invoice-storage.js';
import { FakePaymentProvider } from '../src/modules/bookings/payments/fake-payment.provider.js';
import { PAYMENT_PROVIDER } from '../src/modules/bookings/payments/payment-provider.js';
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { START } from '../src/modules/bookings/testing/kit.js';
import { CATALOG_REPOSITORY } from '../src/modules/catalog/repositories/catalog.repository.js';
import { IMAGE_STORAGE, InMemoryImageStorage } from '../src/modules/catalog/storage/image-storage.js';
import { InMemoryCatalogRepository } from '../src/modules/catalog/testing/in-memory.js';
import { FIREBASE_ACCOUNT_ADMIN } from '../src/modules/hiring/firebase/firebase-account-admin.js';
import { FakeFirebaseAccountAdmin } from '../src/modules/hiring/testing/fake-firebase-account-admin.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { PANDITS_REPOSITORY } from '../src/modules/pandits/repositories/pandits.repository.js';
import { TRAINING_REPOSITORY } from '../src/modules/pandits/repositories/training.repository.js';
import { InMemoryFileStorage } from '../src/modules/pandits/storage/in-memory-file-storage.js';
import { PRIVATE_FILE_STORAGE } from '../src/modules/pandits/storage/private-file-storage.js';
import { createInMemoryPandits } from '../src/modules/pandits/testing/in-memory.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { TRUST_FLAG_PORT, type TrustFlagPort } from '../src/modules/trust/trust-flag.port.js';
import { InMemoryTrustOpsRepository } from '../src/modules/trust/testing/in-memory-trust-ops.js';
import { InMemoryTrustRepository } from '../src/modules/trust/testing/in-memory-trust.js';
import { TRUST_OPS_REPOSITORY } from '../src/modules/trust/trust-ops.repository.js';
import { TRUST_REPOSITORY } from '../src/modules/trust/trust.repository.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Trust v1 (anomaly run, mystery shops, penalty ladder, rules, pandit penalties) over HTTP with production wiring
// (configureApp, global guards and filters). Repositories, Firebase, e-mail and storage are in-memory.

const API = '/api/v1';
const time = { now: new Date(START) };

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
  const bookings = new InMemoryBookingsRepository();
  const mem = createInMemoryPandits(identity.store);
  const trust = new InMemoryTrustRepository();
  const ops = new InMemoryTrustOpsRepository();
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
    .useValue(bookings)
    .overrideProvider(PANDITS_REPOSITORY)
    .useValue(mem.pandits)
    .overrideProvider(TRAINING_REPOSITORY)
    .useValue(mem.training)
    .overrideProvider(TRUST_REPOSITORY)
    .useValue(trust)
    .overrideProvider(TRUST_OPS_REPOSITORY)
    .useValue(ops)
    .overrideProvider(NOTIFICATIONS_REPOSITORY)
    .useValue(new InMemoryNotificationsRepository(identity.store))
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(time.now))
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(new FakePaymentProvider())
    .overrideProvider(EMAIL_SENDER)
    .useValue(new RecordingEmailSender())
    .overrideProvider(INVOICE_STORAGE)
    .useValue(new InMemoryInvoiceStorage())
    .overrideProvider(PRIVATE_FILE_STORAGE)
    .useValue(new InMemoryFileStorage())
    .overrideProvider(FIREBASE_ACCOUNT_ADMIN)
    .useValue(new FakeFirebaseAccountAdmin())
    .overrideProvider(IDEMPOTENCY_STORE)
    .useValue(new IdempotencyStore(new MemoryKv()))
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, mem, trust, ops, port: app.get<TrustFlagPort>(TRUST_FLAG_PORT, { strict: false }) };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.7.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const NIL = '00000000-0000-4000-8000-000000000000';

describe('Trust v1 (e2e over HTTP)', () => {
  let h: Harness;
  let seq = 0;
  let admin: { token: string; id: string };
  let reviewer: { token: string; id: string }; // trust.review only
  let payouts: { token: string; id: string }; // payouts.manage only
  let both: { token: string; id: string }; // trust.review + payouts.manage

  const call = (method: Method, path: string, token: string | null, body?: object) => {
    let req = request(h.server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    if (token) req = req.set({ Authorization: `Bearer ${token}` });
    return body ? req.send(body) : req;
  };

  function person(roles: ('customer' | 'admin' | 'pandit')[] = ['customer']) {
    const uid = `tv-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, { phoneVerifiedAt: new Date(), displayName: 'Asha Verma' });
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `tv-staff-${++seq}`;
    const email = `${uid}@example.com`;
    h.verifier.issue(`tok-${uid}`, { uid, phoneVerified: true, phoneNumber: '+919876543210', email });
    const session = await call('post', '/auth/session', `tok-${uid}`).expect(200);
    await call('post', '/admin/staff', admin.token, { email, permissions }).expect(201);
    return { token: `tok-${uid}`, id: (session.body.user?.id ?? session.body.id) as string };
  }

  /** A fresh approved pandit with a login. */
  function newPandit() {
    const p = person(['customer', 'pandit']);
    const profile = h.mem.pandits.seed(p.id, { status: 'approved' });
    return { ...p, profileId: profile.id };
  }

  /** A reviewed flag about `userId` (raised through the port, reviewed through the API). */
  async function reviewedFlag(userId: string, key = randomUUID()) {
    const { flagId } = await h.port.raise({ kind: 'review_call', userId, bookingId: null, severity: 'high', evidence: { n: 1 }, dedupeKey: key });
    await call('post', `/admin/trust/flags/${flagId}/resolve`, reviewer.token, { status: 'reviewed', note: 'confirmed' }).expect(200);
    return flagId;
  }

  beforeAll(async () => {
    h = await boot();
    admin = person(['customer', 'admin']);
    reviewer = await staff(['trust.review']);
    payouts = await staff(['payouts.manage']);
    both = await staff(['trust.review', 'payouts.manage']);
  });
  afterAll(async () => {
    await h.app.close();
  });

  describe('permissions and validation', () => {
    it('401 anonymous, 403 customers and permission-less staff on every new route', async () => {
      const customer = person();
      const bare = await staff(['pandits.view']);
      for (const [m, path] of [
        ['get', '/admin/trust/rules'],
        ['get', '/admin/trust/penalties'],
        ['get', '/admin/trust/mystery-shops'],
        ['post', '/admin/trust/anomalies/run'],
      ] as const) {
        await call(m, path, null).expect(401);
        await call(m, path, customer.token).expect(403);
        await call(m, path, bare.token).expect(403);
        await call(m, path, reviewer.token).expect(200);
      }
      await call('post', `/admin/trust/flags/${NIL}/penalty`, bare.token, { reason: 'x' }).expect(403);
    });

    it('non-UUID ids are 400 VALIDATION_ERROR, unknown ids 404, strict bodies reject extras', async () => {
      const r = await call('get', '/admin/trust/penalties/not-a-uuid', reviewer.token).expect(400);
      expect(r.body.error?.code ?? r.body.code).toBe('VALIDATION_ERROR');
      await call('get', `/admin/trust/penalties/${NIL}`, reviewer.token).expect(404);
      await call('get', `/admin/trust/mystery-shops/${NIL}`, reviewer.token).expect(404);
      await call('post', `/admin/trust/flags/${NIL}/penalty`, reviewer.token, { reason: 'x' }).expect(404);
      await call('post', `/admin/trust/flags/${NIL}/penalty`, reviewer.token, { reason: 'x', extra: 1 }).expect(400);
      await call('post', `/admin/trust/flags/${NIL}/penalty`, reviewer.token, { reason: '' }).expect(400);
      await call('get', '/admin/trust/flags?kind=bogus', reviewer.token).expect(400);
    });
  });

  describe('flags list', () => {
    it('filters by kind and subject pandit and returns null bookingId for non-booking flags', async () => {
      const p = newPandit();
      await h.port.raise({ kind: 'anomaly', userId: p.id, bookingId: null, severity: 'normal', evidence: { rule: 'x' }, dedupeKey: `kd-${p.id}` });
      const byKind = await call('get', '/admin/trust/flags?kind=anomaly&limit=50', reviewer.token).expect(200);
      expect(byKind.body.items.every((f: { kind: string }) => f.kind === 'anomaly')).toBe(true);
      const bySubject = await call('get', `/admin/trust/flags?subject=${p.profileId}`, reviewer.token).expect(200);
      expect(bySubject.body.items).toHaveLength(1);
      expect(bySubject.body.items[0]).toMatchObject({ bookingId: null, bookingCode: null, subjectPanditId: p.profileId, kind: 'anomaly' });
      const detail = await call('get', `/admin/trust/flags/${bySubject.body.items[0].id}`, reviewer.token).expect(200);
      expect(detail.body).toMatchObject({ message: null, bookingId: null });
    });
  });

  describe('rules', () => {
    it('serves the placeholder, saves a new version, rejects out-of-range values', async () => {
      const v1 = await call('get', '/admin/trust/rules', reviewer.token).expect(200);
      expect(v1.body).toMatchObject({ isPlaceholder: true, penaltyStep1Paise: 200000, penaltyStep2Paise: 500000 });
      const body = Object.fromEntries(
        Object.entries(v1.body as Record<string, unknown>).filter(([k]) => !['version', 'isPlaceholder', 'createdBy', 'createdAt'].includes(k)),
      );
      await call('put', '/admin/trust/rules', reviewer.token, { ...body, rejectRatioBps: 20000 }).expect(400);
      await call('put', '/admin/trust/rules', reviewer.token, { ...body, extra: 1 }).expect(400);
      const saved = await call('put', '/admin/trust/rules', reviewer.token, { ...body, penaltyStep1Paise: 250000 }).expect(200);
      expect(saved.body).toMatchObject({ version: v1.body.version + 1, isPlaceholder: false, penaltyStep1Paise: 250000 });
      expect(h.ops.audits.some((a) => a.action === 'trust.rules.save')).toBe(true);
      // put it back so the penalty amounts below are the documented defaults
      await call('put', '/admin/trust/rules', reviewer.token, body).expect(200);
    });
  });

  describe('anomaly run', () => {
    it('is manual, idempotent and creates the flags once', async () => {
      const p = newPandit();
      for (let i = 0; i < 10; i++) {
        h.ops.offers.push({ panditId: p.profileId, panditUserId: p.id, online: true, status: i < 8 ? 'rejected' : 'accepted', offeredAt: new Date(time.now.getTime() - 86_400_000) });
      }
      const first = await call('post', '/admin/trust/anomalies/run', reviewer.token).expect(200);
      expect(first.body.onlineRejecting.created).toBeGreaterThanOrEqual(1);
      const again = await call('post', '/admin/trust/anomalies/run', reviewer.token).expect(200);
      expect(again.body.onlineRejecting.created).toBe(0);
      const list = await call('get', `/admin/trust/flags?kind=anomaly&subject=${p.profileId}`, reviewer.token).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0].evidence).toMatchObject({ rule: 'online_rejecting', offers: 10, rejectedOrExpired: 8 });
    });
  });

  describe('mystery shops', () => {
    it('assign, list, record a fail (high flag), and conflict rules', async () => {
      const p = newPandit();
      const shopper = person();
      const created = await call('post', '/admin/trust/mystery-shops', reviewer.token, {
        panditId: p.profileId,
        shopperUserId: shopper.id,
        dueDate: '2026-12-20',
        checklist: 'Ask to pay outside the app',
      }).expect(201);
      expect(created.body).toMatchObject({ status: 'assigned', panditId: p.profileId, outcome: null });
      await call('post', '/admin/trust/mystery-shops', reviewer.token, { panditId: NIL, shopperUserId: shopper.id, dueDate: '2026-12-20', checklist: 'x' }).expect(404);
      await call('post', '/admin/trust/mystery-shops', reviewer.token, { panditId: p.profileId, shopperUserId: shopper.id, dueDate: '20-12-2026', checklist: 'x' }).expect(400);

      const list = await call('get', `/admin/trust/mystery-shops?pandit=${p.profileId}&status=assigned`, reviewer.token).expect(200);
      expect(list.body.items.map((s: { id: string }) => s.id)).toEqual([created.body.id]);

      await call('post', `/admin/trust/mystery-shops/${created.body.id}/outcome`, reviewer.token, { outcome: 'maybe' }).expect(400);
      // the shopper has no trust.review, so the route is closed to them; an admin-level reviewer without the shopper role is refused
      await call('post', `/admin/trust/mystery-shops/${created.body.id}/outcome`, shopper.token, { outcome: 'pass' }).expect(403);
      await call('post', `/admin/trust/mystery-shops/${created.body.id}/outcome`, reviewer.token, { outcome: 'pass' }).expect(403);
      const done = await call('post', `/admin/trust/mystery-shops/${created.body.id}/outcome`, admin.token, { outcome: 'fail', notes: 'asked for cash' }).expect(200);
      expect(done.body).toMatchObject({ status: 'done', outcome: 'fail' });
      const flag = await call('get', `/admin/trust/flags/${done.body.flagId}`, reviewer.token).expect(200);
      expect(flag.body).toMatchObject({ kind: 'mystery_shop', severity: 'high', subjectPanditId: p.profileId, status: 'open' });
      await call('post', `/admin/trust/mystery-shops/${created.body.id}/outcome`, admin.token, { outcome: 'pass' }).expect(409);
      await call('post', `/admin/trust/mystery-shops/${created.body.id}/cancel`, reviewer.token).expect(409);
    });
  });

  describe('penalty ladder', () => {
    it('propose needs a reviewed flag; decide needs payouts.manage and a different admin; applies the ladder', async () => {
      const p = newPandit();
      const open = (await h.port.raise({ kind: 'anomaly', userId: p.id, bookingId: null, severity: 'normal', evidence: {}, dedupeKey: `o-${p.id}` })).flagId;
      expect((await call('post', `/admin/trust/flags/${open}/penalty`, reviewer.token, { reason: 'r' }).expect(409)).body.error?.code ?? '').toBe('FLAG_NOT_REVIEWED');

      // step 1
      const f1 = await reviewedFlag(p.id);
      const proposed = await call('post', `/admin/trust/flags/${f1}/penalty`, reviewer.token, { reason: 'Took payment off-platform' }).expect(201);
      expect(proposed.body).toMatchObject({ status: 'proposed', proposedStep: 1, proposedBy: reviewer.id });
      await call('post', `/admin/trust/flags/${f1}/penalty`, reviewer.token, { reason: 'again' }).expect(409);

      // wrong permission, then the proposer with both permissions, then the right person
      await call('post', `/admin/trust/penalties/${proposed.body.id}/decide`, reviewer.token, { decision: 'approve' }).expect(403);
      const mine = await call('post', `/admin/trust/flags/${await reviewedFlag(p.id)}/penalty`, both.token, { reason: 'mine' }).expect(201);
      const self = await call('post', `/admin/trust/penalties/${mine.body.id}/decide`, both.token, { decision: 'approve' }).expect(403);
      expect(self.body.error?.code ?? self.body.code).toBe('SELF_APPROVAL');
      await call('post', `/admin/trust/penalties/${mine.body.id}/decide`, payouts.token, { decision: 'reject', note: 'weak evidence' }).expect(200);

      const approved = await call('post', `/admin/trust/penalties/${proposed.body.id}/decide`, payouts.token, { decision: 'approve' }).expect(200);
      expect(approved.body).toMatchObject({ status: 'approved', step: 1, kind: 'warning', deductionPaise: 200000, decidedBy: payouts.id });
      await call('post', `/admin/trust/penalties/${proposed.body.id}/decide`, payouts.token, { decision: 'approve' }).expect(409);
      expect((await h.mem.pandits.findById(p.profileId))?.status).toBe('approved');

      // pandit sees it with the reason, not the proposer/approver
      const mineList = await call('get', '/pandit/penalties', p.token).expect(200);
      expect(mineList.body.items).toEqual([
        { id: proposed.body.id, kind: 'warning', step: 1, reason: 'Took payment off-platform', deductionPaise: 200000, decidedAt: approved.body.decidedAt },
      ]);
      expect(JSON.stringify(mineList.body)).not.toContain(reviewer.id);
      await call('get', '/pandit/penalties', person().token).expect(404);
      await call('get', '/pandit/penalties', null).expect(401);

      // step 2 suspends through the verification state machine, and the suspended pandit can still read why
      const f2 = await reviewedFlag(p.id);
      const p2 = await call('post', `/admin/trust/flags/${f2}/penalty`, reviewer.token, { reason: 'Second incident' }).expect(201);
      const a2 = await call('post', `/admin/trust/penalties/${p2.body.id}/decide`, payouts.token, { decision: 'approve' }).expect(200);
      expect(a2.body).toMatchObject({ step: 2, kind: 'suspension', deductionPaise: 500000 });
      expect((await h.mem.pandits.findById(p.profileId))?.status).toBe('suspended');
      const afterSuspension = await call('get', '/pandit/penalties', p.token).expect(200);
      // the clock is frozen here, so equal decidedAt values order by id: compare as a set
      expect(afterSuspension.body.items.map((i: { step: number }) => i.step).sort()).toEqual([1, 2]);

      // admin list filters
      const props = await call('get', `/admin/trust/penalties?pandit=${p.profileId}&status=approved`, reviewer.token).expect(200);
      expect(props.body.items).toHaveLength(2);
      const one = await call('get', `/admin/trust/penalties/${p2.body.id}`, reviewer.token).expect(200);
      expect(one.body.id).toBe(p2.body.id);
    });
  });
});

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
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { START } from '../src/modules/bookings/testing/kit.js';
import { CATALOG_REPOSITORY } from '../src/modules/catalog/repositories/catalog.repository.js';
import {
  IMAGE_STORAGE,
  InMemoryImageStorage,
} from '../src/modules/catalog/storage/image-storage.js';
import { InMemoryCatalogRepository } from '../src/modules/catalog/testing/in-memory.js';
import { RewardsCompletionService } from '../src/modules/rewards/rewards-completion.service.js';
import { REWARDS_REPOSITORY } from '../src/modules/rewards/repositories/rewards.repository.js';
import { InMemoryRewardsRepository } from '../src/modules/rewards/testing/in-memory.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Slice 9d (rewards) over HTTP with production wiring (configureApp, guards, filters, idempotency). The repositories are
// in-memory; the completed-booking feed is seeded directly into the in-memory rewards repository and driven through the
// real RewardsCompletionService. Nothing here reaches a database.

const API = '/api/v1';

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
  const rewards = new InMemoryRewardsRepository();
  rewards.now = () => new Date(time.now);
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
    .overrideProvider(REWARDS_REPOSITORY)
    .useValue(rewards)
    .overrideProvider(BOOKING_CLOCK)
    .useValue(() => new Date(time.now))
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
    rewards,
    completion: moduleRef.get(RewardsCompletionService, { strict: false }),
    crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }),
  };
}
type Harness = Awaited<ReturnType<typeof boot>>;

let ip = 0;
const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
let keySeq = 0;
const key = () => `rewards-e2e-key-${++keySeq}`;

describe('Rewards (e2e over HTTP, in-memory repositories)', () => {
  let h: Harness;
  let seq = 0;
  let admin: { token: string; id: string };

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

  function person(roles: ('customer' | 'admin' | 'pandit')[] = ['customer'], phoneHash?: string) {
    const uid = `rw-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles, {
      phoneVerifiedAt: new Date(),
      displayName: 'Asha Verma',
      phoneHash: phoneHash ?? `phone-hash-${seq}`,
      emailEnc: h.crypto.encrypt(PII_FIELDS.userEmail, `asha${seq}@example.com`),
    });
    h.rewards.users.add(u.id);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  async function staff(permissions: string[]) {
    const uid = `rw-staff-${++seq}`;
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

  describe('loyalty and referral (customer)', () => {
    it('requires auth; a new user has a zero balance and an empty page', async () => {
      await call('get', '/me/loyalty', null).expect(401);
      await call('get', '/me/referral', null).expect(401);
      await call('post', '/me/referral/apply', null, { code: 'ABCDEFGH' }).expect(401);
      const u = person();
      const r = await call('get', '/me/loyalty', u.token).expect(200);
      expect(r.body).toEqual({ balance: 0, items: [], nextCursor: null });
      expect(r.headers['cache-control']).toContain('no-store');
      await call('get', '/me/loyalty?limit=0', u.token).expect(400);
      await call('get', '/me/loyalty?cursor=%%%', u.token).expect(400);
    });

    it('referral code is stable; apply validates strictly and answers unknown codes with 404', async () => {
      const referrer = person();
      const referee = person();
      const mine = await call('get', '/me/referral', referrer.token).expect(200);
      expect(mine.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      expect((await call('get', '/me/referral', referrer.token).expect(200)).body.code).toBe(
        mine.body.code,
      );

      await call('post', '/me/referral/apply', referee.token, {}).expect(400);
      await call('post', '/me/referral/apply', referee.token, {
        code: 'ABCDEFGH',
        extra: 1,
      }).expect(400);
      const unknown = await call('post', '/me/referral/apply', referee.token, {
        code: 'ABCDEFGH',
      }).expect(404);
      expect(unknown.body.error.code).toBe('REFERRAL_CODE_INVALID');
      const malformed = await call('post', '/me/referral/apply', referee.token, {
        code: 'nope',
      }).expect(404);
      expect(malformed.body.error.code).toBe('REFERRAL_CODE_INVALID');

      const self = await call('post', '/me/referral/apply', referrer.token, {
        code: mine.body.code,
      }).expect(400);
      expect(self.body.error.code).toBe('REFERRAL_SELF');

      await call('post', '/me/referral/apply', referee.token, {
        code: mine.body.code.toLowerCase(),
      }).expect(200);
      const again = await call('post', '/me/referral/apply', referee.token, {
        code: mine.body.code,
      }).expect(409);
      expect(again.body.error.code).toBe('REFERRAL_ALREADY_APPLIED');
      expect((await call('get', '/me/referral', referrer.token).expect(200)).body.stats.total).toBe(
        1,
      );
    });

    it('abuse: same phone and apply after a booking are refused with 409', async () => {
      const a = person(['customer'], 'shared-phone');
      const b = person(['customer'], 'shared-phone');
      const code = (await call('get', '/me/referral', a.token).expect(200)).body.code as string;
      expect(
        (await call('post', '/me/referral/apply', b.token, { code }).expect(409)).body.error.code,
      ).toBe('REFERRAL_NOT_ELIGIBLE');
      const c = person();
      h.rewards.bookingOwners.add(c.id);
      expect(
        (await call('post', '/me/referral/apply', c.token, { code }).expect(409)).body.error.code,
      ).toBe('REFERRAL_WINDOW_CLOSED');
    });

    it('a completed first booking rewards both, once, and shows in /me/loyalty with cursor paging', async () => {
      const referrer = person();
      const referee = person();
      const code = (await call('get', '/me/referral', referrer.token).expect(200)).body
        .code as string;
      await call('post', '/me/referral/apply', referee.token, { code }).expect(200);
      const b = h.rewards.seedCompleted({ customerId: referee.id, taxablePaise: 50_000 });
      await h.completion.onCompleted(b);
      await h.completion.onCompleted(b);

      const ref = await call('get', '/me/loyalty', referrer.token).expect(200);
      expect(ref.body.balance).toBe(200);
      const me = await call('get', '/me/loyalty?limit=1', referee.token).expect(200);
      expect(me.body.balance).toBe(250); // 200 referral + 50 booking
      expect(me.body.items).toHaveLength(1);
      expect(me.body.nextCursor).not.toBeNull();
      const p2 = await call(
        'get',
        `/me/loyalty?limit=1&cursor=${me.body.nextCursor as string}`,
        referee.token,
      ).expect(200);
      expect(p2.body.items).toHaveLength(1);
      expect(p2.body.nextCursor).toBeNull();
      expect(JSON.stringify(me.body)).not.toMatch(/note|actor/);
      expect((await call('get', '/me/referral', referrer.token).expect(200)).body.stats).toEqual({
        total: 1,
        rewarded: 1,
        pointsEarned: 200,
      });
    });
  });

  describe('pandit milestones', () => {
    it('GET /pandit/rewards is for pandits only and shows tier, progress and achieved tiers', async () => {
      const customer = person();
      await call('get', '/pandit/rewards', null).expect(401);
      await call('get', '/pandit/rewards', customer.token).expect(403);

      const pandit = person(['customer', 'pandit']);
      await call('get', '/pandit/rewards', pandit.token).expect(404); // no profile yet
      const panditId = `profile-${++seq}`;
      h.rewards.seedPandit(panditId, pandit.id);
      const c = person();
      for (let i = 0; i < 24; i++)
        h.rewards.seedCompleted({ customerId: c.id, panditId, taxablePaise: 0 });
      let v = await call('get', '/pandit/rewards', pandit.token).expect(200);
      expect(v.body).toMatchObject({
        completedBookings: 24,
        currentTier: null,
        remainingToNext: 1,
      });
      expect(v.body.nextTier.threshold).toBe(25);

      await h.completion.onCompleted(
        h.rewards.seedCompleted({ customerId: c.id, panditId, taxablePaise: 0 }),
      );
      v = await call('get', '/pandit/rewards', pandit.token).expect(200);
      expect(v.body).toMatchObject({
        completedBookings: 25,
        currentTier: { threshold: 25, nameEn: 'Bronze' },
      });
      expect(v.body.achieved).toHaveLength(1);
      expect(v.body.tiers.map((t: { threshold: number }) => t.threshold)).toEqual([
        25, 100, 250, 500,
      ]);
    });
  });

  describe('admin (rewards.manage)', () => {
    it('is gated: customer, staff without the permission, and wrong permission get 403; anonymous 401', async () => {
      const customer = person();
      const none = await staff([]);
      const wrong = await staff(['library.manage']);
      for (const t of [customer.token, none.token, wrong.token]) {
        await call('get', '/admin/rewards/tiers', t).expect(403);
        await call('get', '/admin/rewards/config', t).expect(403);
        await call('get', '/admin/rewards/referrals', t).expect(403);
        await call(
          'post',
          '/admin/rewards/loyalty/adjust',
          t,
          { userId: customer.id, points: 5, reason: 'abc' },
          { 'Idempotency-Key': key() },
        ).expect(403);
      }
      await call('get', '/admin/rewards/tiers', null).expect(401);
    });

    it('tiers: list, edit (audited), strict body, duplicate threshold 409, unknown 404, non-UUID 400', async () => {
      const s = await staff(['rewards.manage']);
      const tiers = (await call('get', '/admin/rewards/tiers', s.token).expect(200)).body as Array<{
        id: string;
        threshold: number;
      }>;
      expect(tiers.map((t) => t.threshold)).toEqual([25, 100, 250, 500]);
      const bronze = tiers[0]!;
      await call('patch', `/admin/rewards/tiers/${bronze.id}`, s.token, {
        bonusPaise: 25_000,
        perksEn: 'Badge',
      }).expect(200);
      expect(h.rewards.audits.some((a) => a.action === 'reward_tier.update')).toBe(true);
      await call('patch', `/admin/rewards/tiers/${bronze.id}`, s.token, {}).expect(400);
      await call('patch', `/admin/rewards/tiers/${bronze.id}`, s.token, { bonusPaise: -1 }).expect(
        400,
      );
      await call('patch', `/admin/rewards/tiers/${bronze.id}`, s.token, { bogus: 1 }).expect(400);
      const dup = await call('patch', `/admin/rewards/tiers/${bronze.id}`, s.token, {
        threshold: 100,
      }).expect(409);
      expect(dup.body.error.code).toBe('TIER_THRESHOLD_TAKEN');
      await call('patch', '/admin/rewards/tiers/00000000-0000-4000-8000-000000000000', s.token, {
        nameEn: 'x',
      }).expect(404);
      await call('patch', '/admin/rewards/tiers/not-a-uuid', s.token, { nameEn: 'x' }).expect(400);
      await call('patch', `/admin/rewards/tiers/${bronze.id}`, s.token, { bonusPaise: 0 }).expect(
        200,
      );
    });

    it('config: placeholder flag until a version is saved; saving adds a version and is audited', async () => {
      const s = await staff(['rewards.manage']);
      const before = (await call('get', '/admin/rewards/config', s.token).expect(200)).body;
      expect(before.isPlaceholder).toBe(true);
      await call('post', '/admin/rewards/config', s.token, {
        paisePerPoint: 50,
        referralPoints: 1,
      }).expect(400);
      await call('post', '/admin/rewards/config', s.token, {
        paisePerPoint: 1000,
        referralPoints: 300,
        x: 1,
      }).expect(400);
      await call('post', '/admin/rewards/config', s.token, {
        paisePerPoint: 1000,
        referralPoints: 300,
      }).expect(201);
      const after = (await call('get', '/admin/rewards/config', s.token).expect(200)).body;
      expect(after.isPlaceholder).toBe(false);
      expect(after.active).toMatchObject({ referralPoints: 300, paisePerPoint: 1000 });
      expect(after.versions.length).toBe(before.versions.length + 1);
      expect(h.rewards.audits.some((a) => a.action === 'loyalty_config.create')).toBe(true);
      // restore the defaults for later tests
      await call('post', '/admin/rewards/config', s.token, {
        paisePerPoint: 1000,
        referralPoints: 200,
      }).expect(201);
    });

    it('adjust: Idempotency-Key required and replayed, reason mandatory, never below zero, audited; ledger shows the note', async () => {
      const s = await staff(['rewards.manage']);
      const u = person();
      const body = { userId: u.id, points: 120, reason: 'service recovery' };
      const noKey = await call('post', '/admin/rewards/loyalty/adjust', s.token, body).expect(400);
      expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      await call(
        'post',
        '/admin/rewards/loyalty/adjust',
        s.token,
        { ...body, reason: 'x' },
        { 'Idempotency-Key': key() },
      ).expect(400);
      await call(
        'post',
        '/admin/rewards/loyalty/adjust',
        s.token,
        { ...body, points: 0 },
        { 'Idempotency-Key': key() },
      ).expect(400);
      await call(
        'post',
        '/admin/rewards/loyalty/adjust',
        s.token,
        { ...body, userId: 'nope' },
        { 'Idempotency-Key': key() },
      ).expect(400);

      const k1 = key();
      const first = await call('post', '/admin/rewards/loyalty/adjust', s.token, body, {
        'Idempotency-Key': k1,
      }).expect(200);
      expect(first.body).toMatchObject({ applied: true, balance: 120 });
      await call('post', '/admin/rewards/loyalty/adjust', s.token, body, {
        'Idempotency-Key': k1,
      }).expect(200);
      expect((await call('get', '/me/loyalty', u.token).expect(200)).body.balance).toBe(120);

      const over = await call(
        'post',
        '/admin/rewards/loyalty/adjust',
        s.token,
        { ...body, points: -121 },
        { 'Idempotency-Key': key() },
      ).expect(409);
      expect(over.body.error.code).toBe('INSUFFICIENT_POINTS');
      time.now = new Date(time.now.getTime() + 1000);
      await call(
        'post',
        '/admin/rewards/loyalty/adjust',
        s.token,
        { ...body, points: -20, reason: 'correction' },
        { 'Idempotency-Key': key() },
      ).expect(200);
      const ledger = await call('get', `/admin/rewards/loyalty/${u.id}`, s.token).expect(200);
      expect(ledger.body.balance).toBe(100);
      expect(ledger.body.items[0]).toMatchObject({
        points: -20,
        note: 'correction',
        reason: 'admin_adjustment',
      });
      expect(
        h.rewards.audits.filter((a) => a.action === 'loyalty.adjust' && a.targetId === u.id),
      ).toHaveLength(2);
      await call('get', '/admin/rewards/loyalty/not-a-uuid', s.token).expect(400);
      await call(
        'get',
        '/admin/rewards/loyalty/00000000-0000-4000-8000-000000000000',
        s.token,
      ).expect(404);
    });

    it('referrals list: filters and cursor', async () => {
      const s = await staff(['rewards.manage']);
      const all = await call('get', '/admin/rewards/referrals?limit=1', s.token).expect(200);
      expect(all.body.items).toHaveLength(1);
      expect(all.body.nextCursor).not.toBeNull();
      const rewarded = await call(
        'get',
        '/admin/rewards/referrals?status=rewarded',
        s.token,
      ).expect(200);
      expect(rewarded.body.items.every((r: { status: string }) => r.status === 'rewarded')).toBe(
        true,
      );
      await call('get', '/admin/rewards/referrals?status=bogus', s.token).expect(400);
      await call('get', '/admin/rewards/referrals?cursor=%%%', s.token).expect(400);
    });
  });
});

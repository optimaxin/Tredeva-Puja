import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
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
import { BookingTransitions } from '../src/modules/bookings/booking-transitions.service.js';
import { BOOKING_CLOCK } from '../src/modules/bookings/clock.js';
import { BOOKINGS_REPOSITORY } from '../src/modules/bookings/repositories/bookings.repository.js';
import { InMemoryBookingsRepository } from '../src/modules/bookings/testing/in-memory.js';
import { SLOT_ISO, SLUG, START } from '../src/modules/bookings/testing/kit.js';
import { TransitionObservers } from '../src/modules/bookings/transition-observers.js';
import { CALL_REPOSITORY } from '../src/modules/calls/call.repository.js';
import { InMemoryCallRepository } from '../src/modules/calls/testing/in-memory-call.js';
import { CATALOG_REPOSITORY } from '../src/modules/catalog/repositories/catalog.repository.js';
import {
  IMAGE_STORAGE,
  InMemoryImageStorage,
} from '../src/modules/catalog/storage/image-storage.js';
import { InMemoryCatalogRepository } from '../src/modules/catalog/testing/in-memory.js';
import { CHAT_REPOSITORY } from '../src/modules/chat/chat.repository.js';
import { InMemoryChatRepository } from '../src/modules/chat/testing/in-memory-chat.js';
import { DISPATCH_REPOSITORY } from '../src/modules/dispatch/repositories/dispatch.repository.js';
import { InMemoryDispatchRepository } from '../src/modules/dispatch/testing/in-memory.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { MemoryKv, REALTIME_KV } from '../src/modules/realtime/kv/realtime-kv.js';
import { PANDIT_DIRECTORY } from '../src/modules/realtime/pandit-directory.js';
import { InMemoryPanditDirectory } from '../src/modules/realtime/testing/in-memory-pandit-directory.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { TRACKING_SUMMARY_REPOSITORY } from '../src/modules/tracking/tracking-summary.repository.js';
import { InMemoryTrackingSummaryRepository } from '../src/modules/tracking/testing/in-memory-tracking-summary.js';
import { TRUST_REPOSITORY } from '../src/modules/trust/trust.repository.js';
import { InMemoryTrustRepository } from '../src/modules/trust/testing/in-memory-trust.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../src/common/crypto/pii-crypto.js';
import { LOYALTY_PORT } from '../src/modules/rewards/loyalty.port.js';
import { TRUST_FLAG_PORT } from '../src/modules/trust/trust-flag.port.js';
import { FakeLoyalty, FakeTrust } from '../src/modules/reviews/testing/kit.js';
import { InMemoryReviewsRepository } from '../src/modules/reviews/testing/in-memory.js';
import { ReviewCallsService } from '../src/modules/reviews/review-calls.service.js';
import { REVIEWS_REPOSITORY } from '../src/modules/reviews/reviews.repository.js';

// Slice 9a over HTTP with production wiring. Repositories are in-memory; loyalty and trust are fakes. Nothing reaches a database.

const API = '/api/v1';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const clock = { now: START.getTime() };
const at = (ms: number) => {
  clock.now = ms;
};

class Kv implements KeyValueBackend {
  private readonly data = new Map<string, string>();
  setIfAbsent(key: string, value: string) {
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

describe('Reviews and review calls (e2e over HTTP)', () => {
  let app: Awaited<ReturnType<typeof boot>>['app'];
  let server: ReturnType<typeof app.getHttpServer>;
  let verifier: FakeTokenVerifier;
  let identity: ReturnType<typeof createInMemoryIdentity>;
  let repo: InMemoryBookingsRepository;
  let catalog: InMemoryCatalogRepository;
  let directory: InMemoryPanditDirectory;
  let reviewsRepo: InMemoryReviewsRepository;
  let loyalty: FakeLoyalty;
  let trust: FakeTrust;
  let transitions: BookingTransitions;
  let observers: TransitionObservers;
  let crypto: PiiCrypto;
  let pujaId: string;
  let seq = 0;
  let ip = 0;
  let keySeq = 0;

  async function boot() {
    const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '100000' });
    verifier = new FakeTokenVerifier();
    identity = createInMemoryIdentity();
    repo = new InMemoryBookingsRepository();
    repo.clock = () => new Date(clock.now);
    catalog = new InMemoryCatalogRepository();
    directory = new InMemoryPanditDirectory();
    loyalty = new FakeLoyalty();
    trust = new FakeTrust();
    reviewsRepo = new InMemoryReviewsRepository(repo, {
      bookings: () =>
        [...repo.bookings.values()]
          .filter((b) => b.panditId && b.completedAt && ['completed', 'reviewed'].includes(b.status))
          .map((b) => ({ bookingId: b.id, customerId: b.customerId, panditId: b.panditId!, completedAt: b.completedAt!, status: b.status })),
      context: async (bookingId, customerId, panditId) => {
        const cust = identity.store.users.find((u) => u.id === customerId);
        return {
          bookingCode: repo.bookings.get(bookingId)?.code ?? '',
          pujaNameEn: 'Satyanarayan Katha',
          pujaNameHi: 'सत्यनारायण कथा',
          customerName: cust?.displayName ?? null,
          customerPhoneEnc: cust?.phoneEnc ?? null,
          panditName: 'Pt. Ramesh',
          panditUserId: await directory.userIdOf(panditId),
        };
      },
    });
    reviewsRepo.now = () => new Date(clock.now);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV).useValue(env)
      .overrideProvider(TOKEN_VERIFIER).useValue(verifier)
      .overrideProvider(CLAIMS_WRITER).useValue(verifier)
      .overrideProvider(USERS_REPOSITORY).useValue(identity.users)
      .overrideProvider(ADDRESSES_REPOSITORY).useValue(identity.addresses)
      .overrideProvider(FAMILY_MEMBERS_REPOSITORY).useValue(identity.familyMembers)
      .overrideProvider(AUDIT_REPOSITORY).useValue(identity.audit)
      .overrideProvider(STAFF_REPOSITORY).useValue(new InMemoryStaffRepository(identity.store))
      .overrideProvider(CATALOG_REPOSITORY).useValue(catalog)
      .overrideProvider(IMAGE_STORAGE).useValue(new InMemoryImageStorage())
      .overrideProvider(BOOKINGS_REPOSITORY).useValue(repo)
      .overrideProvider(DISPATCH_REPOSITORY).useValue(new InMemoryDispatchRepository(repo))
      .overrideProvider(NOTIFICATIONS_REPOSITORY).useValue(new InMemoryNotificationsRepository(identity.store))
      .overrideProvider(CHAT_REPOSITORY).useValue(new InMemoryChatRepository())
      .overrideProvider(CALL_REPOSITORY).useValue(new InMemoryCallRepository())
      .overrideProvider(TRACKING_SUMMARY_REPOSITORY).useValue(new InMemoryTrackingSummaryRepository())
      .overrideProvider(TRUST_REPOSITORY).useValue(new InMemoryTrustRepository())
      .overrideProvider(PANDIT_DIRECTORY).useValue(directory)
      .overrideProvider(REALTIME_KV).useValue(new MemoryKv(() => clock.now))
      .overrideProvider(REVIEWS_REPOSITORY).useValue(reviewsRepo)
      .overrideProvider(LOYALTY_PORT).useValue(loyalty)
      .overrideProvider(TRUST_FLAG_PORT).useValue(trust)
      // TRUST_FLAG_PORT is provided by slice 9c; until that module is in the tree the token does not exist, so the service is built here.
      .overrideProvider(ReviewCallsService).useFactory({ factory: (c: PiiCrypto) => new ReviewCallsService(reviewsRepo, c, trust, () => new Date(clock.now)), inject: [PII_CRYPTO] })
      .overrideProvider(BOOKING_CLOCK).useValue(() => new Date(clock.now))
      .overrideProvider(IDEMPOTENCY_STORE).useValue(new IdempotencyStore(new Kv()))
      .compile();
    const a = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(a, env);
    return { app: a, crypto: moduleRef.get<PiiCrypto>(PII_CRYPTO, { strict: false }) };
  }

  beforeAll(async () => {
    const b = await boot();
    app = b.app;
    crypto = b.crypto;
    server = app.getHttpServer();
    transitions = app.get(BookingTransitions, { strict: false });
    observers = app.get(TransitionObservers, { strict: false });
    pujaId = catalog.seedPuja(
      { slug: SLUG, nameEn: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
      { modes: [{ mode: 'online', durationMinutes: 60, basePricePaise: 50_000 }] },
    ).id;
  });
  afterAll(async () => {
    await app.close();
  });

  const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
  const key = () => `rev-key-${++keySeq}`;
  const call = (method: 'get' | 'post' | 'put', path: string, token: string | null, body?: object, headers: Record<string, string> = {}) => {
    let req = request(server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    if (token) req = req.set({ Authorization: `Bearer ${token}` });
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return body ? req.send(body) : req;
  };

  interface Person {
    id: string;
    token: string;
  }
  function person(roles: ('customer' | 'pandit' | 'admin')[] = ['customer'], extra: Record<string, unknown> = {}): Person {
    const uid = `rv-${++seq}`;
    const u = identity.users.seedUser(uid, roles, { phoneVerifiedAt: new Date(), ...extra });
    verifier.issue(`tok-${uid}`, { uid, roleClaims: [] });
    return { id: u.id, token: `tok-${uid}` };
  }

  /** A paid online booking run through to `completed`. */
  async function completedBooking() {
    at(START.getTime());
    const customer = person(['customer'], { displayName: 'Asha Verma' });
    identity.store.users.find((u) => u.id === customer.id)!.phoneEnc = crypto.encrypt(PII_FIELDS.userPhone, '+919876543210');
    const pandit = person(['pandit']);
    const profile = repo.seedPandit({ specializations: [SLUG], userId: pandit.id });
    directory.link(profile.id, pandit.id);
    const created = await call('post', '/bookings', customer.token, { pujaTypeId: pujaId, mode: 'online', scheduledFor: SLOT_ISO, language: 'hi' }, { 'Idempotency-Key': key() }).expect(201);
    const bookingId = created.body.id as string;
    await call('post', `/bookings/${bookingId}/pay`, customer.token, undefined, { 'Idempotency-Key': key() }).expect(200);
    await call('post', '/payments/fake/capture', customer.token, { bookingId }).expect(200);
    await transitions.apply(bookingId, 'assign_pandit', { userId: null, role: 'system' }, { panditId: profile.id });
    for (const event of ['pandit_depart', 'pandit_arrive', 'start', 'complete'] as const) {
      await transitions.apply(bookingId, event, { userId: pandit.id, role: 'pandit' });
    }
    await observers.idle();
    return { customer, pandit, panditId: profile.id, bookingId };
  }

  it('tags are served to a signed-in user and the public list needs no login', async () => {
    const t = await call('get', '/reviews/tags', person().token).expect(200);
    expect(t.body.items).toHaveLength(10);
    expect(t.body.items[0]).toEqual(expect.objectContaining({ key: 'punctual', labelHi: expect.any(String) }));
    await call('get', '/reviews/tags', null).expect(401);
    await call('get', `/pandits/${randomUUID()}/reviews`, null).expect(200);
    await call('get', '/pandits/not-a-uuid/reviews', null).expect(400);
  });

  it('a customer reviews a completed booking: 201, booking becomes reviewed, 409 on a repeat, 404 for strangers, validation is strict', async () => {
    const s = await completedBooking();
    await call('get', `/bookings/${s.bookingId}/review`, s.customer.token).expect(404);
    await call('post', `/bookings/${s.bookingId}/review`, person().token, { rating: 5 }).expect(404);
    await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 6 }).expect(400);
    await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 5, tags: ['nope'] }).expect(400);
    await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 5, extra: 1 }).expect(400);
    await call('post', '/bookings/not-a-uuid/review', s.customer.token, { rating: 5 }).expect(400);
    await call('post', `/bookings/${s.bookingId}/review`, null, { rating: 5 }).expect(401);

    const ok = await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 5, tags: ['punctual'], text: 'Very good puja.' }).expect(201);
    expect(ok.body).toMatchObject({ rating: 5, tags: ['punctual'], status: 'published', bookingId: s.bookingId });
    expect(repo.bookings.get(s.bookingId)!.status).toBe('reviewed');
    const dup = await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 4 }).expect(409);
    expect(dup.body.error.code).toBe('REVIEW_EXISTS');
    await call('get', `/bookings/${s.bookingId}/review`, s.customer.token).expect(200);
    await call('get', `/bookings/${s.bookingId}/review`, person().token).expect(404);
    expect(loyalty.credits).toHaveLength(1);

    const pub = await call('get', `/pandits/${s.panditId}/reviews`, null).expect(200);
    expect(pub.body.stats).toEqual({ count: 1, average: 5, stars: [0, 0, 0, 0, 1] });
    expect(pub.body.items[0]).toMatchObject({ customerFirstName: 'Asha', text: 'Very good puja.' });
    expect(JSON.stringify(pub.body)).not.toContain('Verma');
  });

  it('the review window closes after 14 days', async () => {
    const s = await completedBooking();
    at(START.getTime() + 15 * DAY);
    const r = await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 3 }).expect(409);
    expect(r.body.error.code).toBe('REVIEW_WINDOW_CLOSED');
  });

  it('admin: permission-gated list, hide (reason required) and restore with audit, config and script', async () => {
    const s = await completedBooking();
    const rev = await call('post', `/bookings/${s.bookingId}/review`, s.customer.token, { rating: 1, tags: ['late'] }).expect(201);
    const admin = person(['admin']);
    await call('get', '/admin/reviews', s.customer.token).expect(403);
    await call('get', '/admin/reviews', null).expect(401);
    const list = await call('get', '/admin/reviews?rating=1', admin.token).expect(200);
    expect(list.body.items.some((r: { id: string }) => r.id === rev.body.id)).toBe(true);
    await call('get', '/admin/reviews?rating=9', admin.token).expect(400);
    await call('post', `/admin/reviews/${rev.body.id}/hide`, admin.token, {}).expect(400);
    const hidden = await call('post', `/admin/reviews/${rev.body.id}/hide`, admin.token, { reason: 'abusive' }).expect(200);
    expect(hidden.body.status).toBe('hidden');
    expect((await call('get', `/pandits/${s.panditId}/reviews`, null).expect(200)).body.stats.count).toBe(0);
    await call('post', `/admin/reviews/${rev.body.id}/restore`, admin.token).expect(200);
    expect((await call('get', `/pandits/${s.panditId}/reviews`, null).expect(200)).body.stats.count).toBe(1);
    await call('post', `/admin/reviews/${randomUUID()}/hide`, admin.token, { reason: 'x' }).expect(404);

    const cfg = await call('get', '/admin/reviews/config', admin.token).expect(200);
    expect(cfg.body).toMatchObject({ creditPoints: 50, isPlaceholder: true });
    expect((await call('put', '/admin/reviews/config', admin.token, { creditPoints: 75 }).expect(200)).body.version).toBe(2);
    await call('put', '/admin/reviews/config', admin.token, { creditPoints: -1 }).expect(400);
    expect((await call('put', '/admin/review-script', admin.token, { textEn: 'hello', textHi: 'नमस्ते' }).expect(200)).body.version).toBe(2);
    expect((await call('get', '/admin/review-script', admin.token).expect(200)).body.textEn).toBe('hello');
    expect(reviewsRepo.audits.map((a) => a.action)).toEqual(expect.arrayContaining(['review.hide', 'review.restore', 'reviews.config.update']));
  });

  it('review calls: queue, claim, a second claimer loses, outcome raises flags against the pandit, masked phone only for the caller', async () => {
    const s = await completedBooking();
    const caller = person(['admin']);
    const other = person(['admin']);
    const q = await call('get', '/admin/review-calls?status=pending', caller.token).expect(200);
    const row = q.body.items.find((c: { bookingId: string }) => c.bookingId === s.bookingId);
    expect(row).toMatchObject({ customer: null, puja: { nameEn: 'Satyanarayan Katha' } });

    const claimed = await call('post', `/admin/review-calls/${row.id}/claim`, caller.token).expect(200);
    expect(claimed.body.call.customer).toEqual({ firstName: 'Asha', maskedPhone: '+91******3210' });
    expect(claimed.body.script.version).toBe(2); // the earlier test saved version 2
    const lost = await call('post', `/admin/review-calls/${row.id}/claim`, other.token).expect(409);
    expect(lost.body.error.code).toBe('REVIEW_CALL_NOT_PENDING');
    await call('post', `/admin/review-calls/${row.id}/outcome`, other.token, { reached: false }).expect(403);
    await call('post', `/admin/review-calls/${row.id}/outcome`, caller.token, { reached: true }).expect(400);

    const done = await call('post', `/admin/review-calls/${row.id}/outcome`, caller.token, {
      reached: true, satisfaction: 2, onTime: false, contactSharedOffPlatform: true, askedExtraMoney: true, notes: 'n',
    }).expect(200);
    expect(done.body.status).toBe('done');
    expect(trust.flags.filter((f) => f.bookingId === s.bookingId).map((f) => f.severity).sort()).toEqual(['high', 'normal']);
    expect(trust.flags.every((f) => f.userId === s.pandit.id || f.bookingId !== s.bookingId)).toBe(true);
    await call('post', `/admin/review-calls/${row.id}/outcome`, caller.token, { reached: false }).expect(409);
    await call('get', '/admin/review-calls', s.customer.token).expect(403);
    await call('get', `/admin/review-calls/${row.id}`, caller.token).expect(200);
    await call('get', '/admin/review-calls/not-a-uuid', caller.token).expect(400);
    await call('get', `/admin/review-calls/${randomUUID()}`, caller.token).expect(404);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return --
   JSON bodies are inspected dynamically; their shapes are asserted, not typed. */
import { createHash, createHmac, randomUUID } from 'node:crypto';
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
import { LIVE_VIDEO_REPOSITORY } from '../src/modules/live-video/live-video.repository.js';
import { LIVEKIT_SERVER_API } from '../src/modules/live-video/livekit-api.js';
import { RECORDING_STORAGE } from '../src/modules/live-video/recording-storage.js';
import { FakeLiveKitServerApi } from '../src/modules/live-video/testing/fake-livekit-api.js';
import { InMemoryRecordingStorage } from '../src/modules/live-video/testing/in-memory-recording-storage.js';
import { InMemoryLiveVideoRepository } from '../src/modules/live-video/testing/in-memory.js';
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
import { JOB_QUEUE } from '../src/queue/job-queue.js';
import type { InlineQueue } from '../src/queue/inline-queue.js';
import { OutboxDrainer } from '../src/workers/outbox-drainer.js';

// Slice 8a over HTTP with production wiring (configureApp: raw LiveKit webhook parser, global guards, throttler, filters).
// LiveKit's server API and the private recordings bucket are the in-process fakes; repositories are in-memory. Nothing here
// reaches LiveKit, R2 or a database.

const API = '/api/v1';
const KEY = 'e2e-key';
const SECRET = 'e2e-livekit-secret-that-is-long-enough';
const SLOT = new Date(SLOT_ISO).getTime();
const MIN = 60_000;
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

/** A LiveKit webhook as LiveKit sends it: raw JSON, `Authorization` = HS256 JWT with the base64 SHA-256 of the body. */
function livekitWebhook(body: object, o: { key?: string; secret?: string } = {}) {
  const raw = JSON.stringify(body);
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const iat = Math.floor(clock.now / 1000);
  const unsigned = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: o.key ?? KEY,
    nbf: iat,
    exp: iat + 300,
    sha256: createHash('sha256').update(raw).digest('base64'),
  })}`;
  const auth = `${unsigned}.${createHmac('sha256', o.secret ?? SECRET)
    .update(unsigned)
    .digest('base64url')}`;
  return { raw, auth };
}

describe('Live video (e2e over HTTP)', () => {
  let app: Awaited<ReturnType<typeof boot>>['app'];
  let server: ReturnType<typeof app.getHttpServer>;
  let verifier: FakeTokenVerifier;
  let identity: ReturnType<typeof createInMemoryIdentity>;
  let repo: InMemoryBookingsRepository;
  let catalog: InMemoryCatalogRepository;
  let directory: InMemoryPanditDirectory;
  let liveRepo: InMemoryLiveVideoRepository;
  let fakeApi: FakeLiveKitServerApi;
  let storage: InMemoryRecordingStorage;
  let transitions: BookingTransitions;
  let observers: TransitionObservers;
  let pujaId: string;
  let seq = 0;
  let ip = 0;
  let keySeq = 0;

  async function boot() {
    const env = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      LIVEKIT_URL: 'https://livekit.example.com',
      LIVEKIT_API_KEY: KEY,
      LIVEKIT_API_SECRET: SECRET,
      LIVE_RECORDING_ENABLED: 'true',
      R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
      R2_ACCESS_KEY_ID: 'AK',
      R2_SECRET_ACCESS_KEY: 'SK',
      R2_BUCKET: 'public-catalog',
      R2_RECORDINGS_BUCKET: 'private-recordings',
    });
    verifier = new FakeTokenVerifier();
    identity = createInMemoryIdentity();
    repo = new InMemoryBookingsRepository();
    repo.clock = () => new Date(clock.now);
    catalog = new InMemoryCatalogRepository();
    directory = new InMemoryPanditDirectory();
    liveRepo = new InMemoryLiveVideoRepository(repo, repo);
    liveRepo.now = () => new Date(clock.now);
    fakeApi = new FakeLiveKitServerApi();
    storage = new InMemoryRecordingStorage();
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
      .overrideProvider(DISPATCH_REPOSITORY)
      .useValue(new InMemoryDispatchRepository(repo))
      .overrideProvider(NOTIFICATIONS_REPOSITORY)
      .useValue(new InMemoryNotificationsRepository(identity.store))
      .overrideProvider(CHAT_REPOSITORY)
      .useValue(new InMemoryChatRepository())
      .overrideProvider(CALL_REPOSITORY)
      .useValue(new InMemoryCallRepository())
      .overrideProvider(TRACKING_SUMMARY_REPOSITORY)
      .useValue(new InMemoryTrackingSummaryRepository())
      .overrideProvider(TRUST_REPOSITORY)
      .useValue(new InMemoryTrustRepository())
      .overrideProvider(PANDIT_DIRECTORY)
      .useValue(directory)
      .overrideProvider(REALTIME_KV)
      .useValue(new MemoryKv(() => clock.now))
      .overrideProvider(LIVE_VIDEO_REPOSITORY)
      .useValue(liveRepo)
      .overrideProvider(LIVEKIT_SERVER_API)
      .useValue(fakeApi)
      .overrideProvider(RECORDING_STORAGE)
      .useValue(storage)
      .overrideProvider(BOOKING_CLOCK)
      .useValue(() => new Date(clock.now))
      .overrideProvider(IDEMPOTENCY_STORE)
      .useValue(new IdempotencyStore(new Kv()))
      .compile();
    const a = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(a, env);
    return { app: a };
  }

  beforeAll(async () => {
    ({ app } = await boot());
    server = app.getHttpServer();
    transitions = app.get(BookingTransitions, { strict: false });
    observers = app.get(TransitionObservers, { strict: false });
    pujaId = catalog.seedPuja(
      { slug: SLUG, nameEn: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
      {
        modes: [
          { mode: 'offline', durationMinutes: 120, basePricePaise: 100_000 },
          { mode: 'online', durationMinutes: 60, basePricePaise: 50_000 },
        ],
      },
    ).id;
  });
  afterAll(async () => {
    await app.close();
  });

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const freshIp = () => `10.7.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
  const key = () => `live-key-${++keySeq}`;
  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    token: string | null,
    body?: object,
    headers: Record<string, string> = {},
  ) => {
    let req = request(server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    if (token) req = req.set(bearer(token));
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return body ? req.send(body) : req;
  };

  interface Person {
    id: string;
    token: string;
  }
  function person(roles: ('customer' | 'pandit' | 'admin')[] = ['customer']): Person {
    const uid = `lv-${++seq}`;
    const u = identity.users.seedUser(uid, roles, { phoneVerifiedAt: new Date() });
    verifier.issue(`tok-${uid}`, { uid, roleClaims: [] });
    return { id: u.id, token: `tok-${uid}` };
  }
  function panditPerson(): Person & { panditId: string } {
    const user = person(['pandit']);
    const profile = repo.seedPandit({ specializations: [SLUG], userId: user.id });
    directory.link(profile.id, user.id);
    return { ...user, panditId: profile.id };
  }

  /** A paid ONLINE booking (created through the public API, no address) assigned to a pandit. */
  async function scenario(stage: 'confirmed' | 'in_progress' = 'in_progress') {
    at(START.getTime());
    const customer = person();
    const pandit = panditPerson();
    const created = await call(
      'post',
      '/bookings',
      customer.token,
      { pujaTypeId: pujaId, mode: 'online', scheduledFor: SLOT_ISO, language: 'hi' },
      { 'Idempotency-Key': key() },
    ).expect(201);
    const bookingId = created.body.id as string;
    await call('post', `/bookings/${bookingId}/pay`, customer.token, undefined, {
      'Idempotency-Key': key(),
    }).expect(200);
    await call('post', '/payments/fake/capture', customer.token, { bookingId }).expect(200);
    if (stage === 'in_progress') {
      await transitions.apply(
        bookingId,
        'assign_pandit',
        { userId: null, role: 'system' },
        { panditId: pandit.panditId },
      );
      for (const event of ['pandit_depart', 'pandit_arrive', 'start'] as const) {
        await transitions.apply(bookingId, event, { userId: pandit.id, role: 'pandit' });
      }
      await observers.idle();
    }
    return { customer, pandit, bookingId };
  }
  const room = (id: string) => `booking-${id}`;
  const hook = (body: object, o?: { key?: string; secret?: string }) => {
    const w = livekitWebhook(body, o);
    return request(server)
      .post(`${API}/webhooks/livekit`)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/webhook+json')
      .set('Authorization', w.auth)
      .send(w.raw);
  };
  const joined = (bookingId: string, identityId: string) =>
    hook({
      id: randomUUID(),
      event: 'participant_joined',
      room: { name: room(bookingId) },
      participant: { identity: identityId },
    });

  // ------------------------------------------------------------------------------------------------ status and token
  it('status: a participant sees state, window and consent; strangers and bad ids are refused; offline is not live', async () => {
    const { customer, pandit, bookingId } = await scenario();
    const res = await call('get', `/bookings/${bookingId}/live`, customer.token).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      state: 'scheduled',
      opensAt: new Date(SLOT - 15 * MIN).toISOString(),
      closesAt: new Date(SLOT + 120 * MIN).toISOString(),
      canJoin: false,
      room: room(bookingId),
      recording: { customerConsent: false, panditConsent: false, state: 'none', enabled: true },
    });
    await call('get', `/bookings/${bookingId}/live`, pandit.token).expect(200);
    await call('get', `/bookings/${bookingId}/live`, person().token).expect(404);
    await call('get', `/bookings/${bookingId}/live`, null).expect(401);
    const bad = await call('get', '/bookings/not-a-uuid/live', customer.token).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('token: 409 LIVE_NOT_OPEN with opensAt before the window, then a room-scoped camera+microphone token for each party', async () => {
    const { customer, pandit, bookingId } = await scenario();
    at(SLOT - 20 * MIN);
    const early = await call(
      'post',
      `/bookings/${bookingId}/live/token`,
      customer.token,
      {},
    ).expect(409);
    expect(early.body.error.code).toBe('LIVE_NOT_OPEN');
    expect(early.body.error.details.opensAt).toBe(new Date(SLOT - 15 * MIN).toISOString());
    at(SLOT - 10 * MIN);
    const res = await call('post', `/bookings/${bookingId}/live/token`, customer.token, {}).expect(
      200,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      url: 'wss://livekit.example.com',
      room: room(bookingId),
      audioOnly: false,
    });
    expect(res.body.expiresAt).toBe(new Date(SLOT - 10 * MIN + 30 * MIN).toISOString());
    const [h, p, s] = (res.body.token as string).split('.') as [string, string, string];
    expect(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')).toBe(s);
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({
      iss: KEY,
      sub: customer.id,
      video: {
        room: room(bookingId),
        roomJoin: true,
        canPublishData: false,
        canPublishSources: ['microphone', 'camera'],
        roomAdmin: false,
        roomRecord: false,
      },
    });
    const back = await call('post', `/pandit/jobs/${bookingId}/live/token`, pandit.token).expect(
      200,
    );
    expect(back.body.room).toBe(room(bookingId));
    // no body at all is fine, strangers and wrong routes are refused
    await call('post', `/bookings/${bookingId}/live/token`, person().token, {}).expect(404);
    await call('post', `/pandit/jobs/${bookingId}/live/token`, customer.token).expect(403);
    await call('post', `/pandit/jobs/${bookingId}/live/token`, panditPerson().token).expect(404);
    await call('post', `/bookings/${bookingId}/live/token`, pandit.token, {}).expect(404);
  });

  it('token: audioOnly in the body or the query drops the camera; unknown body keys and bad values are 400s', async () => {
    const { customer, pandit, bookingId } = await scenario();
    at(SLOT);
    const sources = (t: string) =>
      JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()).video.canPublishSources;
    const a = await call('post', `/bookings/${bookingId}/live/token`, customer.token, {
      audioOnly: true,
    }).expect(200);
    expect(a.body.audioOnly).toBe(true);
    expect(sources(a.body.token)).toEqual(['microphone']);
    const q = await call(
      'post',
      `/pandit/jobs/${bookingId}/live/token?audioOnly=true`,
      pandit.token,
    ).expect(200);
    expect(q.body.audioOnly).toBe(true);
    expect(sources(q.body.token)).toEqual(['microphone']);
    const strict = await call('post', `/bookings/${bookingId}/live/token`, customer.token, {
      audioOnly: true,
      extra: 1,
    }).expect(400);
    expect(strict.body.error.code).toBe('VALIDATION_ERROR');
    await call('post', `/bookings/${bookingId}/live/token`, customer.token, {
      audioOnly: 'yes',
    }).expect(400);
    await call(
      'post',
      `/bookings/${bookingId}/live/token?audioOnly=maybe`,
      customer.token,
      {},
    ).expect(400);
  });

  it('an offline booking answers 409 LIVE_NOT_ONLINE_BOOKING (to its owner only)', async () => {
    at(START.getTime());
    const customer = person();
    panditPerson();
    const address = await call('post', '/me/addresses', customer.token, {
      label: 'Home',
      line1: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
    }).expect(201);
    const created = await call(
      'post',
      '/bookings',
      customer.token,
      {
        pujaTypeId: pujaId,
        mode: 'offline',
        scheduledFor: SLOT_ISO,
        addressId: address.body.id,
        language: 'hi',
      },
      { 'Idempotency-Key': key() },
    ).expect(201);
    const id = created.body.id as string;
    const res = await call('get', `/bookings/${id}/live`, customer.token).expect(409);
    expect(res.body.error.code).toBe('LIVE_NOT_ONLINE_BOOKING');
    await call('get', `/bookings/${id}/live`, person().token).expect(404);
  });

  // ------------------------------------------------------------------------------------------------ network check
  it('network-check: strict body, server-side verdict and recommended mode, either participant', async () => {
    const { customer, pandit, bookingId } = await scenario();
    const path = `/bookings/${bookingId}/live/network-check`;
    expect(
      (
        await call('post', path, customer.token, {
          downKbps: 4000,
          upKbps: 2500,
          rttMs: 60,
        }).expect(200)
      ).body,
    ).toEqual({ verdict: 'good', recommendedMode: 'video' });
    expect(
      (
        await call('post', path, pandit.token, { downKbps: 400, upKbps: 200, rttMs: 600 }).expect(
          200,
        )
      ).body,
    ).toEqual({ verdict: 'audio_only', recommendedMode: 'audio' });
    expect(
      (
        await call('post', path, customer.token, { downKbps: 10, upKbps: 10, rttMs: 600 }).expect(
          200,
        )
      ).body,
    ).toEqual({ verdict: 'poor', recommendedMode: 'audio' });
    await call('post', path, customer.token, { downKbps: 1, upKbps: 1 }).expect(400);
    await call('post', path, customer.token, {
      downKbps: 1,
      upKbps: 1,
      rttMs: 1,
      verdict: 'good',
    }).expect(400);
    await call('post', path, customer.token, { downKbps: -1, upKbps: 1, rttMs: 1 }).expect(400);
    await call('post', path, customer.token, { downKbps: 1.5, upKbps: 1, rttMs: 1 }).expect(400);
    await call('post', path, person().token, { downKbps: 1, upKbps: 1, rttMs: 1 }).expect(404);
    expect(liveRepo.checks.filter((c) => c.bookingId === bookingId)).toHaveLength(3);
  });

  // ------------------------------------------------------------------------------------------------ consent
  it('consent: each party for themselves, strict body, withdrawable before live, 409 after, strangers 404', async () => {
    const { customer, pandit, bookingId } = await scenario();
    const c = `/bookings/${bookingId}/live/recording-consent`;
    const p = `/pandit/jobs/${bookingId}/live/recording-consent`;
    expect(
      (await call('put', c, customer.token, { consent: true }).expect(200)).body.recording,
    ).toMatchObject({ customerConsent: true, panditConsent: false });
    expect(
      (await call('put', p, pandit.token, { consent: true }).expect(200)).body.recording,
    ).toMatchObject({ customerConsent: true, panditConsent: true });
    expect(
      (await call('put', c, customer.token, { consent: false }).expect(200)).body.recording
        .customerConsent,
    ).toBe(false);
    await call('put', c, customer.token, { consent: true }).expect(200);
    await call('put', c, customer.token, { consent: 'true' }).expect(400);
    await call('put', c, customer.token, { consent: true, by: 'x' }).expect(400);
    await call('put', c, customer.token, {}).expect(400);
    await call('put', c, pandit.token, { consent: true }).expect(404);
    await call('put', p, customer.token, { consent: true }).expect(403);
    await call('put', c, person().token, { consent: true }).expect(404);
    at(SLOT);
    await joined(bookingId, customer.id).expect(200);
    await joined(bookingId, pandit.id).expect(200);
    for (const [path, who] of [
      [c, customer],
      [p, pandit],
    ] as const) {
      const late = await call('put', path, who.token, { consent: false }).expect(409);
      expect(late.body.error.code).toBe('LIVE_ALREADY_STARTED');
    }
  });

  // ------------------------------------------------------------------------------------------------ webhook + recording
  it('webhook: raw body signature; bad or missing signature is 400 and stores nothing; redeliveries are idempotent', async () => {
    const { customer, pandit, bookingId } = await scenario();
    at(SLOT);
    const body = {
      id: 'EV-same',
      event: 'participant_joined',
      room: { name: room(bookingId) },
      participant: { identity: customer.id },
    };
    const sent = (o?: { key?: string; secret?: string }) => hook(body, o);
    expect((await sent()).body).toEqual({ status: 'accepted' });
    expect((await sent()).body).toEqual({ status: 'accepted' });
    expect(
      liveRepo.events.filter((e) => e.bookingId === bookingId && e.kind === 'participant_joined'),
    ).toHaveLength(1);
    const bad = await sent({ secret: 'not-the-secret-not-the-secret-not-the' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
    expect((await sent({ key: 'other-key' })).status).toBe(400);
    const w = livekitWebhook(body);
    const noAuth = await request(server)
      .post(`${API}/webhooks/livekit`)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/webhook+json')
      .send(w.raw);
    expect(noAuth.status).toBe(400);
    const tampered = await request(server)
      .post(`${API}/webhooks/livekit`)
      .set('X-Forwarded-For', freshIp())
      .set('Authorization', w.auth)
      .set('Content-Type', 'application/webhook+json')
      .send(w.raw.replace('EV-same', 'EV-evil'));
    expect(tampered.status).toBe(400);
    // pandit joins: live
    await joined(bookingId, pandit.id).expect(200);
    const s = await call('get', `/bookings/${bookingId}/live`, customer.token).expect(200);
    expect(s.body.state).toBe('live');
    // a webhook for a room that is no booking is acknowledged and ignored
    expect(
      (await hook({ id: 'x1', event: 'room_started', room: { name: 'other-room' } })).body,
    ).toEqual({ status: 'ignored' });
  });

  it('recording: both consent, both join, the job starts one egress, the customer (only) gets a 15 min signed link, admin deletes it audited', async () => {
    const { customer, pandit, bookingId } = await scenario();
    await call('put', `/bookings/${bookingId}/live/recording-consent`, customer.token, {
      consent: true,
    }).expect(200);
    await call('put', `/pandit/jobs/${bookingId}/live/recording-consent`, pandit.token, {
      consent: true,
    }).expect(200);
    at(SLOT);
    await joined(bookingId, customer.id).expect(200);
    await joined(bookingId, pandit.id).expect(200);
    // earlier tests left due rows too (batches of 50): drain until the queue is quiet
    for (let i = 0; i < 6; i++) {
      await app.get(OutboxDrainer, { strict: false }).tick();
      await app.get<InlineQueue>(JOB_QUEUE).idle();
    }
    const mine = fakeApi.recordings.filter((r) => r.roomName === room(bookingId));
    expect(mine).toHaveLength(1);
    expect(mine[0]!.target.bucket).toBe('recordings-private');
    // not ready yet
    await call('get', `/bookings/${bookingId}/live/recording`, customer.token).expect(404);
    const egressId = mine[0]!.egressId;
    await hook({
      id: randomUUID(),
      event: 'egress_started',
      egressInfo: { egressId, roomName: room(bookingId), status: 'EGRESS_ACTIVE' },
    }).expect(200);
    at(SLOT + 30 * MIN);
    await hook({
      id: randomUUID(),
      event: 'egress_ended',
      egressInfo: {
        egressId,
        roomName: room(bookingId),
        status: 'EGRESS_COMPLETE',
        fileResults: [{ filename: 'f', duration: '1800000000000' }],
      },
    }).expect(200);
    const link = await call('get', `/bookings/${bookingId}/live/recording`, customer.token).expect(
      200,
    );
    expect(link.headers['cache-control']).toBe('no-store');
    expect(link.body.url).toContain(`recordings/${bookingId}/`);
    expect(link.body.expiresAt).toBe(new Date(SLOT + 30 * MIN + 15 * MIN).toISOString());
    await call('get', `/bookings/${bookingId}/live/recording`, pandit.token).expect(404);
    await call('get', `/bookings/${bookingId}/live/recording`, person().token).expect(404);
    const status = await call('get', `/bookings/${bookingId}/live`, customer.token).expect(200);
    expect(status.body.recording.state).toBe('ready');

    // admin: permission gating, detail without the file, audited delete
    const admin = person(['admin']);
    const detail = await call('get', `/admin/live-sessions/${bookingId}`, admin.token).expect(200);
    expect(detail.body.recording).toMatchObject({ state: 'ready', durationSeconds: 1800 });
    expect(JSON.stringify(detail.body)).not.toContain('recordings/');
    expect(detail.body.events.map((e: any) => e.kind)).toEqual(
      expect.arrayContaining(['live_started', 'recording_ready']),
    );
    await call('post', `/admin/live-sessions/${bookingId}/recording/delete`, customer.token, {
      reason: 'x',
    }).expect(403);
    await call(
      'post',
      `/admin/live-sessions/${bookingId}/recording/delete`,
      admin.token,
      {},
    ).expect(400);
    await call('post', `/admin/live-sessions/${bookingId}/recording/delete`, admin.token, {
      reason: 'x',
      more: 1,
    }).expect(400);
    const del = await call(
      'post',
      `/admin/live-sessions/${bookingId}/recording/delete`,
      admin.token,
      { reason: 'privacy request' },
    ).expect(200);
    expect(del.body.recording.state).toBe('deleted');
    expect(liveRepo.audits.filter((a) => a.targetId === bookingId)).toEqual([
      expect.objectContaining({
        actorId: admin.id,
        action: 'live_session.recording.delete',
        after: { recordingState: 'deleted', reason: 'privacy request' },
      }),
    ]);
    expect(storage.deleted).toHaveLength(1);
    await call('get', `/bookings/${bookingId}/live/recording`, customer.token).expect(404);
  });

  it('admin list: filters by state and IST day, bookings.manage only', async () => {
    const admin = person(['admin']);
    const list = await call(
      'get',
      '/admin/live-sessions?state=live&date=2026-12-03',
      admin.token,
    ).expect(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    for (const i of list.body.items) expect(i).toMatchObject({ state: 'live' });
    expect(
      (await call('get', '/admin/live-sessions?date=2026-12-09', admin.token).expect(200)).body
        .items,
    ).toEqual([]);
    await call('get', '/admin/live-sessions?state=weird', admin.token).expect(400);
    await call('get', '/admin/live-sessions?bogus=1', admin.token).expect(400);
    await call('get', '/admin/live-sessions', person().token).expect(403);
    await call('get', '/admin/live-sessions', null).expect(401);
    await call('get', '/admin/live-sessions/not-a-uuid', admin.token).expect(400);
    await call('get', `/admin/live-sessions/${randomUUID()}`, admin.token).expect(404);
  });
});

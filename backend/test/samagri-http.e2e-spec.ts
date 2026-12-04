/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return --
   JSON bodies are inspected dynamically; their shapes are asserted, not typed. */
import { generateKeyPairSync } from 'node:crypto';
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
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { MemoryKv, REALTIME_KV } from '../src/modules/realtime/kv/realtime-kv.js';
import { PANDIT_DIRECTORY } from '../src/modules/realtime/pandit-directory.js';
import { InMemoryPanditDirectory } from '../src/modules/realtime/testing/in-memory-pandit-directory.js';
import { SAMAGRI_REPOSITORY } from '../src/modules/samagri/repositories/samagri.repository.js';
import { InMemorySamagriRepository } from '../src/modules/samagri/testing/in-memory.js';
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

// Slice 9e over HTTP with production wiring (configureApp: global guards, throttler, filters). Repositories are in-memory
// and the Ed25519 keys are generated here; nothing reaches a database.

const API = '/api/v1';
const clock = { now: START.getTime() };
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64');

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

describe('Samagri (e2e over HTTP)', () => {
  let app: Awaited<ReturnType<typeof boot>>['app'];
  let server: ReturnType<typeof app.getHttpServer>;
  let verifier: FakeTokenVerifier;
  let identity: ReturnType<typeof createInMemoryIdentity>;
  let repo: InMemoryBookingsRepository;
  let catalog: InMemoryCatalogRepository;
  let directory: InMemoryPanditDirectory;
  let samagri: InMemorySamagriRepository;
  let transitions: BookingTransitions;
  let observers: TransitionObservers;
  let pujaId: string;
  let admin: { id: string; token: string };
  let seq = 0;
  let ip = 0;
  let keySeq = 0;

  async function boot() {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const env = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      ...{
        KIT_SIGNING_PRIVATE_KEY: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })),
        KIT_SIGNING_PUBLIC_KEY: b64(publicKey.export({ type: 'spki', format: 'pem' })),
      },
    });
    verifier = new FakeTokenVerifier();
    identity = createInMemoryIdentity();
    repo = new InMemoryBookingsRepository();
    repo.clock = () => new Date(clock.now);
    catalog = new InMemoryCatalogRepository();
    directory = new InMemoryPanditDirectory();
    samagri = new InMemorySamagriRepository();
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
      .overrideProvider(SAMAGRI_REPOSITORY)
      .useValue(samagri)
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
      { modes: [{ mode: 'online', durationMinutes: 60, basePricePaise: 50_000 }] },
    ).id;
    samagri.seedPuja(pujaId);
    admin = person(['admin']);
  });
  afterAll(async () => {
    await app.close();
  });

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
  const key = () => `samagri-key-${++keySeq}`;
  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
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
    const uid = `sg-${++seq}`;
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

  /** A paid ONLINE booking assigned to a pandit (status pandit_assigned). */
  async function scenario() {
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
    await transitions.apply(
      bookingId,
      'assign_pandit',
      { userId: null, role: 'system' },
      { panditId: pandit.panditId },
    );
    await observers.idle();
    return { customer, pandit, bookingId };
  }

  async function kitWithStock(stock: number) {
    const kit = await call('post', '/admin/samagri/kits', admin.token, {
      sku: `SKU-${++keySeq}`,
      nameEn: 'Katha kit',
      nameHi: 'कथा किट',
      items: [{ nameEn: 'Rice', nameHi: 'चावल', qty: 1, unit: 'kg' }],
    }).expect(201);
    await call('patch', `/admin/samagri/kits/${kit.body.id}`, admin.token, {
      status: 'active',
    }).expect(200);
    const point = await call('post', '/admin/samagri/pickup-points', admin.token, {
      name: 'Godowlia store',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
      address: 'Godowlia chowk',
    }).expect(201);
    if (stock > 0) {
      await call('post', '/admin/samagri/stock/receive', admin.token, {
        kitId: kit.body.id,
        pickupPointId: point.body.id,
        quantity: stock,
      }).expect(200);
    }
    return { kitId: kit.body.id as string, pointId: point.body.id as string };
  }
  const issue = (kitId: string, pointId: string, count: number) =>
    call('post', '/admin/samagri/units', admin.token, { kitId, pickupPointId: pointId, count });

  it('admin endpoints need samagri.manage: anonymous 401, customer and pandit 403, bad ids 400', async () => {
    await call('get', '/admin/samagri/kits', null).expect(401);
    await call('get', '/admin/samagri/kits', person().token).expect(403);
    await call('get', '/admin/samagri/kits', panditPerson().token).expect(403);
    const bad = await call('get', '/admin/samagri/kits/not-a-uuid', admin.token).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const strict = await call('post', '/admin/samagri/kits', admin.token, {
      sku: 'x',
      nameEn: 'a',
      nameHi: 'b',
      extra: 1,
    }).expect(400);
    expect(strict.body.error.code).toBe('VALIDATION_ERROR');
    expect(
      (await call('get', '/admin/samagri/kits', admin.token).expect(200)).headers['cache-control'],
    ).toBe('no-store');
  });

  it('kits, pickup points, stock, issue, label, void: the admin flow, audited, with stock never negative', async () => {
    const { kitId, pointId } = await kitWithStock(2);
    const dup = await call('post', '/admin/samagri/kits', admin.token, {
      sku: (await call('get', `/admin/samagri/kits/${kitId}`, admin.token)).body.sku,
      nameEn: 'a',
      nameHi: 'b',
    }).expect(409);
    expect(dup.body.error.code).toBe('KIT_SKU_TAKEN');

    const issued = await issue(kitId, pointId, 2).expect(201);
    expect(issued.body.items).toHaveLength(2);
    expect(issued.body.items[0].payload).toMatch(/^TK1\.[A-HJ-NP-Z2-9]{12}\.[A-Za-z0-9_-]{86}$/);
    const stock = await call('get', `/admin/samagri/stock?kitId=${kitId}`, admin.token).expect(200);
    expect(stock.body.items[0].onHand).toBe(0);

    const short = await issue(kitId, pointId, 1).expect(409);
    expect(short.body.error.code).toBe('INSUFFICIENT_STOCK');
    const neg = await call('post', '/admin/samagri/stock/adjust', admin.token, {
      kitId,
      pickupPointId: pointId,
      delta: -1,
      note: 'lost',
    }).expect(409);
    expect(neg.body.error.code).toBe('INSUFFICIENT_STOCK');

    const unitId = issued.body.items[0].id as string;
    const label = await call('get', `/admin/samagri/units/${unitId}/label`, admin.token).expect(
      200,
    );
    expect(label.body).toMatchObject({
      code: issued.body.items[0].code,
      payload: issued.body.items[0].payload,
      kit: { nameEn: 'Katha kit' },
    });
    const list = await call(
      'get',
      `/admin/samagri/units?kitId=${kitId}&limit=1`,
      admin.token,
    ).expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.nextCursor).toBeTruthy();

    await call('post', `/admin/samagri/units/${unitId}/void`, admin.token, {
      reason: 'damaged label',
    }).expect(200);
    const again = await call('post', `/admin/samagri/units/${unitId}/void`, admin.token, {
      reason: 'damaged label',
    }).expect(409);
    expect(again.body.error.code).toBe('KIT_UNIT_NOT_VOIDABLE');
    expect(
      (await call('get', `/admin/samagri/stock?kitId=${kitId}`, admin.token)).body.items[0].onHand,
    ).toBe(1);
    expect(samagri.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'samagri.kit.create',
        'samagri.unit.issue',
        'samagri.unit.void',
        'samagri.stock.receive',
      ]),
    );
  });

  it('concurrent issues over HTTP never oversell', async () => {
    const { kitId, pointId } = await kitWithStock(3);
    const res = await Promise.all(Array.from({ length: 12 }, () => issue(kitId, pointId, 1)));
    expect(res.filter((r) => r.status === 201)).toHaveLength(3);
    expect(res.filter((r) => r.status === 409)).toHaveLength(9);
    expect(
      (await call('get', `/admin/samagri/stock?kitId=${kitId}`, admin.token)).body.items[0].onHand,
    ).toBe(0);
  });

  it('public verify: a live unit shows the kit; void, unknown and malformed codes are the same 404', async () => {
    const { kitId, pointId } = await kitWithStock(2);
    const issued = await issue(kitId, pointId, 2).expect(201);
    const [a, b] = issued.body.items;
    const ok = await call('get', `/verify/${a.code}`, null).expect(200);
    expect(ok.body).toMatchObject({
      status: 'VALID',
      kit: { nameEn: 'Katha kit', items: [{ nameEn: 'Rice' }] },
      pickupPoint: { city: 'Varanasi' },
    });
    expect(JSON.stringify(ok.body)).not.toMatch(/Godowlia|221001|signature|bookingId/);
    await call('post', `/admin/samagri/units/${b.id}/void`, admin.token, {
      reason: 'lost label',
    }).expect(200);
    const misses = await Promise.all(
      [b.code, 'ABCDEFGHJKLM', 'garbage', '0000'].map((c) => call('get', `/verify/${c}`, null)),
    );
    for (const m of misses) expect(m.status).toBe(404);
    expect(
      new Set(misses.map((m) => JSON.stringify({ ...m.body.error, requestId: null }))).size,
    ).toBe(1);
    expect(misses[0]!.body.error.details).toEqual({ status: 'INVALID' });
  });

  it('pandit scan over HTTP: collect, idempotent re-scan, taken by another, invalid, customer detail, notification', async () => {
    const { kitId, pointId } = await kitWithStock(3);
    await call('put', `/admin/samagri/puja-types/${pujaId}/kit`, admin.token, { kitId }).expect(
      200,
    );
    const { customer, pandit, bookingId } = await scenario();
    const issued = await issue(kitId, pointId, 2).expect(201);
    const [u1, u2] = issued.body.items;

    const before = await call('get', `/bookings/${bookingId}`, customer.token).expect(200);
    expect(before.body.samagriKit).toMatchObject({
      nameEn: 'Katha kit',
      status: 'pending',
      items: [{ nameEn: 'Rice', qty: 1 }],
    });

    const scan = (token: string, payload: string, id = bookingId) =>
      call('post', '/pandit/kits/scan', token, { payload, bookingId: id });
    await scan(customer.token, u1.payload).expect(403);
    await call('post', '/pandit/kits/scan', null, { payload: u1.payload, bookingId }).expect(401);
    const bad = await call('post', '/pandit/kits/scan', pandit.token, {
      payload: u1.payload,
      bookingId: 'nope',
    }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    // Flip a character in the middle of the signature: replacing the last characters can decode to the same bytes.
    const at = u1.payload.length - 20;
    const flip = u1.payload[at] === 'A' ? 'B' : 'A';
    const invalid = await scan(pandit.token, `${u1.payload.slice(0, at)}${flip}${u1.payload.slice(at + 1)}`).expect(422);
    expect(invalid.body.error.code).toBe('KIT_INVALID');

    const ok = await scan(pandit.token, u1.payload).expect(200);
    expect(ok.body).toMatchObject({
      alreadyCollected: false,
      unit: { code: u1.code, status: 'picked_up' },
      kit: { nameEn: 'Katha kit' },
    });
    const again = await scan(pandit.token, u1.payload).expect(200);
    expect(again.body.alreadyCollected).toBe(true);

    const other = panditPerson();
    expect((await scan(other.token, u1.payload).expect(404)).body.error.code).toBe(
      'BOOKING_NOT_FOUND',
    );
    // A second booking for another pandit scanning the same, already taken, unit:
    const second = await scenario();
    const taken = await scan(second.pandit.token, u1.payload, second.bookingId).expect(409);
    expect(taken.body.error.code).toBe('KIT_ALREADY_TAKEN');
    const nextOk = await scan(second.pandit.token, u2.payload, second.bookingId).expect(200);
    expect(nextOk.body.alreadyCollected).toBe(false);

    const after = await call('get', `/bookings/${bookingId}`, customer.token).expect(200);
    expect(after.body.samagriKit.status).toBe('collected');
    expect(after.body.events.map((e: any) => e.event)).toContain('samagri_kit_collected');
    const notes = await call('get', '/me/notifications', customer.token).expect(200);
    expect(JSON.stringify(notes.body)).toContain('samagri_kit_collected');
    // The unit is no longer verifiable as unused? It stays genuine (VALID) after pickup.
    await call('get', `/verify/${u1.code}`, null).expect(200);
  });

  it('a booking whose puja type has no kit has no samagriKit field', async () => {
    const { customer, bookingId } = await scenario();
    await call('put', `/admin/samagri/puja-types/${pujaId}/kit`, admin.token, {
      kitId: null,
    }).expect(200);
    const res = await call('get', `/bookings/${bookingId}`, customer.token).expect(200);
    expect(res.body).not.toHaveProperty('samagriKit');
  });
});

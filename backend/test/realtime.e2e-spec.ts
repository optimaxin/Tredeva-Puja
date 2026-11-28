/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return --
   socket payloads and JSON bodies are inspected dynamically; their shapes are asserted, not typed. */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io as connectIo, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { AddressInfo } from 'node:net';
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
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { MemoryKv } from '../src/modules/realtime/kv/realtime-kv.js';
import { REALTIME_KV } from '../src/modules/realtime/kv/realtime-kv.js';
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

// Slice 6b over a REAL socket.io-client against the production wiring (configureApp attaches Socket.IO to the Nest HTTP
// server; the in-memory adapter is used because there is no REDIS_URL). Fake Firebase verifier, fake payments,
// in-memory repositories, and one controllable clock shared by the services and the realtime KV.

const API = '/api/v1';
const ORIGIN = 'http://app.example.com';
const SECRET = 'e2e-livekit-secret-that-is-long-enough';
const HOME = { lat: 12.9716, lng: 77.5946 }; // the address the customers book
const FAR = { lat: 12.9916, lng: 77.5946 }; // ~2.2 km away
const SLOT = new Date(SLOT_ISO).getTime();
const PHONE = '9876543210';

const clock = { now: START.getTime() };
const advance = (ms: number) => {
  clock.now += ms;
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

// ---------------------------------------------------------------------------------------------------- client helpers
interface Logged {
  event: string;
  payload: any;
}

/** A connected socket that records every server event, with ack and "wait for" helpers. */
class Client {
  readonly log: Logged[] = [];
  constructor(
    readonly socket: Socket,
    readonly userId: string,
  ) {
    socket.onAny((event: string, ...args: unknown[]) => this.log.push({ event, payload: args[0] }));
  }

  of(event: string): any[] {
    return this.log.filter((l) => l.event === event).map((l) => l.payload);
  }

  async next(event: string, where: (p: any) => boolean = () => true, ms = 2000): Promise<any> {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = this.of(event).find(where);
      if (hit !== undefined) return hit;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${event}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  /** Emits with an ack callback; rejects when the server does not answer. */
  emit(event: string, payload?: unknown, ms = 2000): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ack for ${event}`)), ms);
      this.socket.emit(event, payload, (ack: unknown) => {
        clearTimeout(timer);
        resolve(ack);
      });
    });
  }

  /** True when the server never calls the ack callback (dropped event). */
  async dropped(event: string, payload?: unknown, ms = 250): Promise<boolean> {
    let answered = false;
    this.socket.emit(event, payload, () => (answered = true));
    await new Promise((r) => setTimeout(r, ms));
    return !answered;
  }

  async quiet(event: string, ms = 200): Promise<void> {
    const before = this.of(event).length;
    await new Promise((r) => setTimeout(r, ms));
    expect(this.of(event).length).toBe(before);
  }
}

describe('Realtime (e2e, socket.io-client)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  let baseUrl: string;
  let verifier: FakeTokenVerifier;
  let identity: ReturnType<typeof createInMemoryIdentity>;
  let repo: InMemoryBookingsRepository;
  let catalog: InMemoryCatalogRepository;
  let directory: InMemoryPanditDirectory;
  let summaries: InMemoryTrackingSummaryRepository;
  let chatRepo: InMemoryChatRepository;
  let trustRepo: InMemoryTrustRepository;
  let transitions: BookingTransitions;
  let observers: TransitionObservers;
  let pujaId: string;
  let seq = 0;
  let ip = 0;
  let keySeq = 0;
  const open: Client[] = [];

  beforeAll(async () => {
    const env = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      SOCKET_CORS_ORIGINS: ORIGIN,
      LIVEKIT_URL: 'https://livekit.example.com',
      LIVEKIT_API_KEY: 'e2e-key',
      LIVEKIT_API_SECRET: SECRET,
    });
    verifier = new FakeTokenVerifier();
    identity = createInMemoryIdentity();
    repo = new InMemoryBookingsRepository();
    repo.clock = () => new Date(clock.now);
    catalog = new InMemoryCatalogRepository();
    directory = new InMemoryPanditDirectory();
    summaries = new InMemoryTrackingSummaryRepository();
    chatRepo = new InMemoryChatRepository();
    trustRepo = new InMemoryTrustRepository();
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
      .useValue(chatRepo)
      .overrideProvider(CALL_REPOSITORY)
      .useValue(new InMemoryCallRepository())
      .overrideProvider(TRACKING_SUMMARY_REPOSITORY)
      .useValue(summaries)
      .overrideProvider(TRUST_REPOSITORY)
      .useValue(trustRepo)
      .overrideProvider(PANDIT_DIRECTORY)
      .useValue(directory)
      .overrideProvider(REALTIME_KV)
      .useValue(new MemoryKv(() => clock.now))
      .overrideProvider(BOOKING_CLOCK)
      .useValue(() => new Date(clock.now))
      .overrideProvider(IDEMPOTENCY_STORE)
      .useValue(new IdempotencyStore(new Kv()))
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
    await app.listen(0, '127.0.0.1');
    server = app.getHttpServer();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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

  afterEach(() => {
    for (const c of open.splice(0)) c.socket.close();
  });

  afterAll(async () => {
    await app.close();
  });

  // ------------------------------------------------------------------------------------------------ fixtures
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
  const key = () => `rt-key-${++keySeq}`;

  function http(
    method: 'get' | 'post',
    path: string,
    token: string,
    body?: object,
    headers: Record<string, string> = {},
  ) {
    let req = request(server)
      [method](`${API}${path}`)
      .set('X-Forwarded-For', freshIp())
      .set(bearer(token));
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return body ? req.send(body) : req;
  }

  interface Person {
    id: string;
    token: string;
  }

  function person(
    roles: ('customer' | 'pandit' | 'admin')[] = ['customer'],
    claims: string[] = [],
  ): Person {
    const uid = `rt-${++seq}`;
    const u = identity.users.seedUser(uid, roles, { phoneVerifiedAt: new Date() });
    verifier.issue(`tok-${uid}`, { uid, roleClaims: claims });
    return { id: u.id, token: `tok-${uid}` };
  }

  /** A pandit with a login, an approved profile near the booking address, linked to the user. */
  function panditPerson(): Person & { panditId: string } {
    const user = person(['pandit']);
    const profile = repo.seedPandit({ specializations: [SLUG], userId: user.id });
    directory.link(profile.id, user.id);
    return { ...user, panditId: profile.id };
  }

  /** A paid (confirmed) booking of a new customer. A free pandit must already exist for the slot. */
  async function paidBooking(customer: Person): Promise<string> {
    const address = await http('post', '/me/addresses', customer.token, {
      label: 'Home',
      line1: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      latitude: HOME.lat,
      longitude: HOME.lng,
    }).expect(201);
    const created = await http(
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
    await http('post', `/bookings/${id}/pay`, customer.token, undefined, {
      'Idempotency-Key': key(),
    }).expect(200);
    await http('post', '/payments/fake/capture', customer.token, { bookingId: id }).expect(200);
    return id;
  }

  type Stage =
    | 'confirmed'
    | 'pandit_assigned'
    | 'pandit_en_route'
    | 'pandit_arrived'
    | 'in_progress'
    | 'completed';
  const LADDER: [Stage, 'pandit_depart' | 'pandit_arrive' | 'start' | 'complete'][] = [
    ['pandit_en_route', 'pandit_depart'],
    ['pandit_arrived', 'pandit_arrive'],
    ['in_progress', 'start'],
    ['completed', 'complete'],
  ];

  async function advanceTo(bookingId: string, pandit: Person, to: Stage): Promise<void> {
    for (const [status, event] of LADDER) {
      if (to === 'pandit_assigned' || to === 'confirmed') break;
      await transitions.apply(bookingId, event, { userId: pandit.id, role: 'pandit' });
      if (status === to) break;
    }
    await observers.idle();
  }

  /** customer + approved pandit + booking, moved to `stage`. */
  async function scenario(stage: Stage = 'pandit_assigned') {
    const customer = person();
    const pandit = panditPerson();
    const bookingId = await paidBooking(customer);
    if (stage !== 'confirmed') {
      await transitions.apply(
        bookingId,
        'assign_pandit',
        { userId: null, role: 'system' },
        { panditId: pandit.panditId },
      );
      await advanceTo(bookingId, pandit, stage);
    }
    return { customer, pandit, bookingId };
  }

  async function connect(
    token: string | undefined,
    userId = '',
    extra: Record<string, unknown> = {},
  ): Promise<Client> {
    const socket = connectIo(baseUrl, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth: token === undefined ? {} : { token },
      extraHeaders: { 'x-forwarded-for': freshIp() },
      ...extra,
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    const client = new Client(socket, userId);
    open.push(client);
    return client;
  }

  /** Connects and returns the handshake failure code the server answered. */
  async function refused(
    token: string | undefined,
    extra: Record<string, unknown> = {},
  ): Promise<string> {
    const err = await connect(token, '', extra).then(
      () => null,
      (e: Error & { data?: { code?: string } }) => e,
    );
    expect(err).not.toBeNull();
    return err!.data?.code ?? err!.message;
  }

  const live = (p: Person) => connect(p.token, p.id);
  const sendBody = (bookingId: string, body: string, clientId: string) => ({
    bookingId,
    body,
    clientId,
  });
  const ping = (bookingId: string, at = FAR, over: object = {}) => ({
    bookingId,
    ...at,
    ts: clock.now,
    ...over,
  });
  const errCode = (ack: any) => ack?.error?.code;

  // ------------------------------------------------------------------------------------------------ handshake
  describe('handshake', () => {
    it('rejects a missing, an unknown and a revoked token, and a token without an application user', async () => {
      expect(await refused(undefined)).toBe('UNAUTHENTICATED');
      expect(await refused('not-a-token')).toBe('UNAUTHENTICATED');
      const revoked = person();
      verifier.revoke(revoked.token);
      expect(await refused(revoked.token)).toBe('TOKEN_REVOKED');
      verifier.issue('tok-ghost', { uid: 'uid-without-user' });
      expect(await refused('tok-ghost')).toBe('USER_NOT_FOUND');
    });

    it('accepts the Authorization bearer header as well as auth.token', async () => {
      const p = person();
      const c = await connect(undefined, p.id, {
        extraHeaders: { 'x-forwarded-for': freshIp(), authorization: `Bearer ${p.token}` },
      });
      expect(c.socket.connected).toBe(true);
    });

    it('refuses a foreign Origin and accepts the configured one', async () => {
      const p = person();
      const bad = await connect(p.token, p.id, {
        extraHeaders: { 'x-forwarded-for': freshIp(), origin: 'https://evil.example' },
      }).then(
        () => 'connected',
        () => 'refused',
      );
      expect(bad).toBe('refused');
      const good = await connect(p.token, p.id, {
        extraHeaders: { 'x-forwarded-for': freshIp(), origin: ORIGIN },
      });
      expect(good.socket.connected).toBe(true);
    });

    it('takes roles from the database, never from the token claims', async () => {
      const { bookingId } = await scenario();
      const faker = person(['customer'], ['admin', 'super_admin']);
      const c = await live(faker);
      const ack = await c.emit('booking.join', { bookingId });
      expect(errCode(ack)).toBe('BOOKING_NOT_FOUND');
    });

    it('puts every socket into its own user room (notification.new reaches it, others do not see it)', async () => {
      const a = person();
      const b = person();
      const ca = await live(a);
      const cb = await live(b);
      const notifications = app.get(NotificationsService, { strict: false });
      await notifications.notify(a.id, 'chat_message', {
        bookingId: '00000000-0000-4000-8000-000000000001',
        code: 'TP-ABC234',
        fromRole: 'pandit',
      });
      const got = await ca.next('notification.new');
      expect(got).toMatchObject({ template: 'chat_message', priority: 'normal', readAt: null });
      expect(typeof got.title).toBe('string');
      expect(got.body).toContain('TP-ABC234');
      await cb.quiet('notification.new');
    });
  });

  // ------------------------------------------------------------------------------------------------ rooms
  describe('booking rooms', () => {
    it('lets the owner, the assigned pandit and an admin join; a stranger and another pandit cannot', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const admin = person(['admin']);
      const asCustomer = await (await live(customer)).emit('booking.join', { bookingId });
      expect(asCustomer).toEqual({ ok: true, party: 'customer' });
      const asPandit = await (await live(pandit)).emit('booking.join', { bookingId });
      expect(asPandit).toEqual({ ok: true, party: 'pandit' });
      const asAdmin = await (await live(admin)).emit('booking.join', { bookingId });
      expect(asAdmin).toEqual({ ok: true, party: 'admin' });

      const stranger = await live(person());
      expect(errCode(await stranger.emit('booking.join', { bookingId }))).toBe('BOOKING_NOT_FOUND');
      const otherPandit = await live(panditPerson());
      expect(errCode(await otherPandit.emit('booking.join', { bookingId }))).toBe(
        'BOOKING_NOT_FOUND',
      );
      expect(
        errCode(
          await stranger.emit('booking.join', {
            bookingId: '00000000-0000-4000-8000-000000000000',
          }),
        ),
      ).toBe('BOOKING_NOT_FOUND');
    });

    it('a stranger never receives what is broadcast to booking:<id>', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const stranger = await live(person());
      await stranger.emit('booking.join', { bookingId }); // refused
      const watcher = await live(person(['admin']));
      await watcher.emit('booking.join', { bookingId });
      await transitions.apply(bookingId, 'pandit_depart', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      expect(
        await watcher.next('booking.status', (p) => p.status === 'pandit_en_route'),
      ).toMatchObject({ bookingId });
      await stranger.quiet('booking.status');
      expect(stranger.of('booking.status')).toHaveLength(0);
      expect(customer.id).toBeTruthy();
    });

    it('booking.leave stops the booking:<id> events', async () => {
      const { pandit, bookingId } = await scenario();
      const admin = await live(person(['admin']));
      await admin.emit('booking.join', { bookingId });
      await transitions.apply(bookingId, 'pandit_depart', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      await admin.next('booking.status', (p) => p.status === 'pandit_en_route');
      expect(await admin.emit('booking.leave', { bookingId })).toEqual({ ok: true });
      await transitions.apply(bookingId, 'pandit_arrive', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      await admin.quiet('booking.status');
      expect(admin.of('booking.status').map((p) => p.status)).toEqual(['pandit_en_route']);
    });

    it('fans booking.status out to both parties without joining, once per transition', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cc = await live(customer);
      const cp = await live(pandit);
      await cc.emit('booking.join', { bookingId }); // in booking room AND user room: still one delivery
      await transitions.apply(bookingId, 'pandit_depart', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      const forCustomer = await cc.next('booking.status', (p) => p.status === 'pandit_en_route');
      expect(forCustomer).toMatchObject({ bookingId, status: 'pandit_en_route' });
      expect(typeof forCustomer.at).toBe('string');
      await cp.next('booking.status', (p) => p.status === 'pandit_en_route');
      await cc.quiet('booking.status');
      expect(cc.of('booking.status').filter((p) => p.status === 'pandit_en_route')).toHaveLength(1);
    });

    it('takes an un-assigned pandit out of the booking room', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cp = await live(pandit);
      await cp.emit('booking.join', { bookingId });
      await transitions.apply(bookingId, 'unassign_pandit', { userId: null, role: 'system' });
      await observers.idle();
      await cp.next('booking.status', (p) => p.status === 'confirmed'); // told via the user room
      await new Promise((r) => setTimeout(r, 100));
      const before = cp.of('booking.status').length;
      await transitions.apply(
        bookingId,
        'cancel',
        { userId: customer.id, role: 'customer' },
        { reason: 'changed my mind' },
      );
      await observers.idle();
      await new Promise((r) => setTimeout(r, 200));
      expect(cp.of('booking.status')).toHaveLength(before); // no longer in booking:<id> nor a party
    });
  });

  // ------------------------------------------------------------------------------------------------ inbound
  describe('inbound validation, unknown events, flood guard', () => {
    it('answers VALIDATION_ERROR for malformed payloads and still serves the next event', async () => {
      const { customer, pandit, bookingId } = await scenario('pandit_en_route');
      const c = await live(customer);
      for (const payload of [
        undefined,
        null,
        'x',
        5,
        [],
        {},
        { bookingId: 'nope' },
        { bookingId, extra: 1 },
      ]) {
        expect(errCode(await c.emit('booking.join', payload))).toBe('VALIDATION_ERROR');
      }
      for (const payload of [
        { bookingId, body: '', clientId: 'c' },
        { bookingId, body: '   ', clientId: 'c' },
        { bookingId, body: 'x'.repeat(1001), clientId: 'c' },
        { bookingId, body: 'hi' },
        { bookingId, body: 'hi', clientId: 'c', role: 'admin' },
        { bookingId: 'nope', body: 'hi', clientId: 'c' },
      ]) {
        const ack = await c.emit('chat.send', payload);
        expect(errCode(ack)).toBe('VALIDATION_ERROR');
      }
      expect(chatRepo.rows).toHaveLength(0);

      const p = await live(pandit);
      for (const over of [
        { lat: 91 },
        { lng: -181 },
        { accuracy: 501 },
        { ts: 'now' },
        { extra: true },
        { lat: '12.9' },
      ]) {
        expect(errCode(await p.emit('tracking.ping', ping(bookingId, FAR, over)))).toBe(
          'VALIDATION_ERROR',
        );
      }
      expect(await c.emit('booking.join', { bookingId })).toMatchObject({ ok: true });
    });

    it('survives an event without an ack callback', async () => {
      const { customer, bookingId } = await scenario();
      const c = await live(customer);
      c.socket.emit('booking.join', { bookingId: 'nope' });
      c.socket.emit('chat.send');
      expect(await c.emit('booking.join', { bookingId })).toMatchObject({ ok: true });
    });

    it('drops unknown events and server-only event names sent by a client: no ack, no broadcast', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const c = await live(customer);
      const cp = await live(pandit);
      await cp.emit('booking.join', { bookingId });
      for (const event of [
        'admin.grant',
        'booking.status',
        'tracking.location',
        'chat.message',
        'notification.new',
        'offer.new',
        'call.incoming',
        'chat.closed',
        '__proto__',
        '',
      ]) {
        expect(await c.dropped(event, { bookingId, status: 'completed', lat: 1, lng: 2 })).toBe(
          true,
        );
      }
      await cp.quiet('booking.status');
      await cp.quiet('tracking.location');
      expect(cp.of('chat.message')).toHaveLength(0);
      expect(cp.of('notification.new')).toHaveLength(0);
    });

    it('rate limits an inbound event per user (RATE_LIMITED) without running the handler', async () => {
      const { customer, bookingId } = await scenario();
      const c = await live(customer);
      for (let i = 0; i < 60; i++)
        expect((await c.emit('booking.join', { bookingId })).ok).toBe(true);
      expect(errCode(await c.emit('booking.join', { bookingId }))).toBe('RATE_LIMITED');
      // the budget is per user and per event: another event still works, the next window works again
      expect(await c.emit('booking.leave', { bookingId })).toEqual({ ok: true });
      advance(61_000);
      expect((await c.emit('booking.join', { bookingId })).ok).toBe(true);
    });

    it('disconnects a socket that floods events', async () => {
      const c = await live(person());
      const closed = new Promise<string>((resolve) => c.socket.once('disconnect', resolve));
      for (let i = 0; i < 260; i++) c.socket.emit('noise', i);
      expect(await closed).toBe('io server disconnect');
    });
  });

  // ------------------------------------------------------------------------------------------------ chat
  describe('chat.send', () => {
    it('stores, acks and fans out to both parties; a retry with the same clientId is deduped', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cc = await live(customer);
      const cp = await live(pandit);
      const ack = await cc.emit('chat.send', sendBody(bookingId, 'Namaste pandit ji', 'cid-1'));
      expect(ack.ok).toBe(true);
      expect(ack.message).toMatchObject({
        bookingId,
        body: 'Namaste pandit ji',
        mine: true,
        senderRole: 'customer',
        flagged: false,
        masked: false,
      });

      const received = await cp.next('chat.message');
      expect(received).toMatchObject({
        id: ack.message.id,
        body: 'Namaste pandit ji',
        mine: false,
        senderRole: 'customer',
      });
      expect(await cc.next('chat.message')).toMatchObject({ id: ack.message.id, mine: true });

      const retry = await cc.emit('chat.send', sendBody(bookingId, 'Namaste pandit ji', 'cid-1'));
      expect(retry.message.id).toBe(ack.message.id);
      await cp.quiet('chat.message');
      expect(cp.of('chat.message')).toHaveLength(1);
      expect(chatRepo.rows).toHaveLength(1);

      const reply = await cp.emit('chat.send', sendBody(bookingId, 'Ji, aa raha hoon', 'cid-2'));
      expect(reply.message).toMatchObject({ mine: true, senderRole: 'pandit' });
      expect(await cc.next('chat.message', (m) => m.id === reply.message.id)).toMatchObject({
        mine: false,
        body: 'Ji, aa raha hoon',
      });
    });

    it('masks contact details per recipient, keeps the original for the sender, and raises a trust flag', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cc = await live(customer);
      const cp = await live(pandit);
      const body = `call me on ${PHONE} please`;
      const ack = await cc.emit('chat.send', sendBody(bookingId, body, 'f-1'));
      expect(ack.message).toMatchObject({ body, flagged: true, masked: false, mine: true });
      expect(ack.message.notice.code).toBe('CONTACT_SHARING_NOT_ALLOWED');

      const toPandit = await cp.next('chat.message');
      expect(toPandit).toMatchObject({ flagged: true, masked: true, mine: false });
      expect(toPandit.body).toContain('••••');
      expect(JSON.stringify(cp.log)).not.toContain(PHONE);
      expect(toPandit.notice).toBeUndefined();
      const toSender = await cc.next('chat.message');
      expect(toSender.body).toBe(body);

      // the HTTP history applies the same masking
      const history = await http(
        'get',
        `/pandit/jobs/${bookingId}/chat/messages`,
        pandit.token,
      ).expect(200);
      expect(history.body.items[0]).toMatchObject({ masked: true });
      expect(JSON.stringify(history.body)).not.toContain(PHONE);

      // admin trust queue: a normal flag with categories only
      const admin = person(['admin']);
      const flags = await http('get', '/admin/trust/flags', admin.token).expect(200);
      const mine = flags.body.items.filter((f: any) => f.bookingId === bookingId);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        kind: 'contact_sharing',
        severity: 'normal',
        status: 'open',
        userId: customer.id,
      });
      expect(JSON.stringify(mine[0])).not.toContain(PHONE);
      // the original is readable by the admin only, through the audited detail route
      const detail = await http('get', `/admin/trust/flags/${mine[0].id}`, admin.token).expect(200);
      expect(detail.body.message.body).toBe(body);
      await http('get', `/admin/trust/flags/${mine[0].id}`, customer.token).expect(403);
    });

    it('escalates to high after three flags by one user and keeps going', async () => {
      const { customer, bookingId } = await scenario();
      const cc = await live(customer);
      for (const [i, text] of [`call ${PHONE}`, 'whatsapp pe aao', 'number de do'].entries()) {
        await cc.emit('chat.send', sendBody(bookingId, text, `h-${i}`));
      }
      const admin = person(['admin']);
      const flags = await http('get', '/admin/trust/flags?status=open', admin.token).expect(200);
      const mine = flags.body.items.filter((f: any) => f.bookingId === bookingId);
      expect(mine.map((f: any) => f.severity)).toEqual(['high', 'high', 'high']);
    });

    it('is refused for a stranger, an admin and an unknown booking (not found, nothing stored)', async () => {
      const { bookingId } = await scenario();
      for (const who of [person(), person(['admin'])]) {
        const c = await live(who);
        expect(errCode(await c.emit('chat.send', sendBody(bookingId, 'hello', 'x')))).toBe(
          'BOOKING_NOT_FOUND',
        );
      }
      const c = await live(person());
      expect(
        errCode(
          await c.emit('chat.send', sendBody('00000000-0000-4000-8000-000000000000', 'hello', 'x')),
        ),
      ).toBe('BOOKING_NOT_FOUND');
      expect(chatRepo.rows.filter((r) => r.bookingId === bookingId)).toHaveLength(0);
    });

    it('is CHAT_CLOSED before a pandit is assigned and 2 h after completion, readable until purge', async () => {
      const early = await scenario('confirmed');
      const ce = await live(early.customer);
      expect(errCode(await ce.emit('chat.send', sendBody(early.bookingId, 'hello', 'x')))).toBe(
        'CHAT_CLOSED',
      );

      const done = await scenario('completed');
      const cd = await live(done.customer);
      const mid = await cd.emit('chat.send', sendBody(done.bookingId, 'thank you', 'a'));
      expect(mid.ok).toBe(true);
      advance(2 * 3_600_000 + 1000);
      expect(errCode(await cd.emit('chat.send', sendBody(done.bookingId, 'one more', 'b')))).toBe(
        'CHAT_CLOSED',
      );
      const listed = await http(
        'get',
        `/bookings/${done.bookingId}/chat/messages`,
        done.customer.token,
      ).expect(200);
      expect(listed.body).toMatchObject({ open: false });
      expect(listed.body.items).toHaveLength(1);
    });

    it('limits a user to 20 messages a minute (CHAT_RATE_LIMITED) and recovers next minute', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cc = await live(customer);
      for (let i = 0; i < 20; i++)
        expect((await cc.emit('chat.send', sendBody(bookingId, `m${i}`, `r-${i}`))).ok).toBe(true);
      expect(errCode(await cc.emit('chat.send', sendBody(bookingId, 'too many', 'r-20')))).toBe(
        'CHAT_RATE_LIMITED',
      );
      expect(
        (await (await live(pandit)).emit('chat.send', sendBody(bookingId, 'me too', 'p-0'))).ok,
      ).toBe(true);
      advance(61_000);
      expect((await cc.emit('chat.send', sendBody(bookingId, 'back', 'r-21'))).ok).toBe(true);
    });

    it('the REST fallback shares the service: the socket peer receives the message', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cp = await live(pandit);
      const res = await http('post', `/bookings/${bookingId}/chat/messages`, customer.token, {
        body: 'via http',
        clientId: 'h-1',
      }).expect(201);
      expect(res.body).toMatchObject({ body: 'via http', mine: true });
      expect(await cp.next('chat.message')).toMatchObject({
        id: res.body.id,
        body: 'via http',
        mine: false,
      });
    });
  });

  // ------------------------------------------------------------------------------------------------ tracking
  describe('tracking.ping', () => {
    it('only the assigned pandit may ping, and only while en route or arrived', async () => {
      const { customer, pandit, bookingId } = await scenario('pandit_assigned');
      const cp = await live(pandit);
      expect(errCode(await cp.emit('tracking.ping', ping(bookingId)))).toBe('TRACKING_NOT_ACTIVE');

      await transitions.apply(bookingId, 'pandit_depart', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      for (const who of [customer, person(), person(['admin']), panditPerson()]) {
        const c = await live(who);
        expect(errCode(await c.emit('tracking.ping', ping(bookingId)))).toBe('BOOKING_NOT_FOUND');
      }
      expect(await cp.emit('tracking.ping', ping(bookingId))).toEqual({ ok: true });

      advance(2100);
      await transitions.apply(bookingId, 'pandit_arrive', { userId: pandit.id, role: 'pandit' });
      expect(await cp.emit('tracking.ping', ping(bookingId, HOME))).toEqual({ ok: true });

      advance(2100);
      await transitions.apply(bookingId, 'start', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      expect(errCode(await cp.emit('tracking.ping', ping(bookingId)))).toBe('TRACKING_NOT_ACTIVE');
    });

    it('broadcasts tracking.location and tracking.eta to the booking room only; 2 s rate limit and skew checks', async () => {
      const { customer, pandit, bookingId } = await scenario('pandit_en_route');
      const cc = await live(customer);
      const cp = await live(pandit);
      const stranger = await live(person());
      const bystander = await live(person()); // a customer who is not on this booking
      await cc.emit('booking.join', { bookingId });
      await stranger.emit('booking.join', { bookingId });

      expect(await cp.emit('tracking.ping', ping(bookingId, FAR, { accuracy: 12 }))).toEqual({
        ok: true,
      });
      const loc = await cc.next('tracking.location');
      expect(loc).toMatchObject({ bookingId, lat: FAR.lat, lng: FAR.lng });
      expect(typeof loc.ts).toBe('string');
      const eta = await cc.next('tracking.eta');
      expect(eta).toMatchObject({ bookingId, source: 'haversine' });
      expect(eta.etaMinutes).toBeGreaterThanOrEqual(1);
      expect(eta.distanceKm).toBeGreaterThan(2);

      // closer than 2 s: acknowledged but dropped, no second broadcast
      expect(await cp.emit('tracking.ping', ping(bookingId, FAR))).toEqual({
        ok: true,
        dropped: true,
      });
      // device clock more than 60 s off
      advance(2100);
      expect(
        errCode(await cp.emit('tracking.ping', ping(bookingId, FAR, { ts: clock.now - 61_000 }))),
      ).toBe('VALIDATION_ERROR');
      expect(
        await cp.emit('tracking.ping', ping(bookingId, FAR, { lat: FAR.lat + 0.001 })),
      ).toEqual({ ok: true });
      await cc.next('tracking.location', (p) => p.lat === FAR.lat + 0.001);
      expect(cc.of('tracking.location')).toHaveLength(2);

      await stranger.quiet('tracking.location');
      expect(stranger.of('tracking.location')).toHaveLength(0);
      expect(bystander.of('tracking.location')).toHaveLength(0);
      expect(cp.of('tracking.location')).toHaveLength(0); // the pandit is not in the room unless it joins

      // the customer detail shows the last point (BookingDetail.tracking)
      const detail = await http('get', `/bookings/${bookingId}`, customer.token).expect(200);
      expect(detail.body.tracking).toMatchObject({
        enabled: true,
        lastPoint: { lat: FAR.lat + 0.001, lng: FAR.lng },
      });
    });

    it('marks the pandit arrived after two pings within 100 m, then writes one coordinate-free summary at completion', async () => {
      const { customer, pandit, bookingId } = await scenario('pandit_en_route');
      const cc = await live(customer);
      const cp = await live(pandit);
      await cp.emit('tracking.ping', ping(bookingId, FAR));
      advance(2100);
      await cp.emit('tracking.ping', ping(bookingId, HOME));
      advance(2100);
      expect((await repo.findById(bookingId))?.status).toBe('pandit_en_route'); // one close ping is not enough
      await cp.emit('tracking.ping', ping(bookingId, HOME));
      await cc.next('booking.status', (p) => p.status === 'pandit_arrived');
      expect((await repo.findById(bookingId))?.status).toBe('pandit_arrived');

      await transitions.apply(bookingId, 'start', { userId: pandit.id, role: 'pandit' });
      await transitions.apply(bookingId, 'complete', { userId: pandit.id, role: 'pandit' });
      await observers.idle();
      const summary = summaries.rows.get(bookingId);
      expect(summary).toMatchObject({ bookingId, pingCount: 3 });
      expect(summary!.distanceM).toBeGreaterThan(2000);
      expect(Object.keys(summary!).sort()).toEqual([
        'bookingId',
        'distanceM',
        'durationS',
        'endedAt',
        'pingCount',
        'startedAt',
      ]);
    });
  });

  // ------------------------------------------------------------------------------------------------ offers, calls
  describe('server pushes', () => {
    it('sends offer.new to the offered pandit user room only, without the street address', async () => {
      const pandit = panditPerson();
      const bystander = panditPerson();
      const customer = person();
      const bookingId = await paidBooking(customer);
      // Pandits seeded by earlier tests have no socket: take them out of the candidate set so the outcome is stable.
      for (const p of repo.pandits.values()) {
        if (p.id !== pandit.panditId && p.id !== bystander.panditId) p.status = 'suspended';
      }
      // The two remaining pandits are both eligible; whoever is rank 1 gets the offer first. Connect both.
      const cp = await live(pandit);
      const cb = await live(bystander);
      const admin = person(['admin']);
      await http('post', `/admin/dispatch/bookings/${bookingId}/start`, admin.token, {}).expect(
        (res) => {
          if (res.status >= 400)
            throw new Error(`start failed: ${res.status} ${JSON.stringify(res.body)}`);
        },
      );
      const offered = [cp, cb];
      await new Promise((r) => setTimeout(r, 300));
      const withOffer = offered.filter((c) => c.of('offer.new').length > 0);
      expect(withOffer).toHaveLength(1);
      const offer = withOffer[0]!.of('offer.new')[0];
      expect(offer).toMatchObject({
        bookingId,
        status: 'offered',
        mode: 'offline',
        puja: { slug: SLUG },
      });
      expect(offer.area).toMatchObject({ city: 'Bengaluru' });
      expect(JSON.stringify(offer)).not.toContain('12 MG Road');
      expect(typeof offer.expiresAt).toBe('string');
    });

    it('rings the other party with call.incoming and issues a signed, room-scoped token inside the call window', async () => {
      const { customer, pandit, bookingId } = await scenario();
      const cp = await live(pandit);
      const cc = await live(customer);
      advance(SLOT - 10 * 60_000 - clock.now);
      const res = await http('post', `/bookings/${bookingId}/call/token`, customer.token).expect(
        200,
      );
      expect(res.body).toMatchObject({
        url: 'wss://livekit.example.com',
        room: `booking-${bookingId}`,
      });
      expect(await cp.next('call.incoming')).toEqual({ bookingId, from: 'customer' });
      const [h, p, s] = (res.body.token as string).split('.') as [string, string, string];
      const { createHmac } = await import('node:crypto');
      expect(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')).toBe(s);
      expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({
        iss: 'e2e-key',
        sub: customer.id,
        video: { room: `booking-${bookingId}`, canPublishData: false },
      });

      const back = await http('post', `/pandit/jobs/${bookingId}/call/token`, pandit.token).expect(
        200,
      );
      expect(back.body.room).toBe(`booking-${bookingId}`);
      expect(await cc.next('call.incoming')).toEqual({ bookingId, from: 'pandit' });

      // outside the window, or a stranger: refused
      await http('post', `/bookings/${bookingId}/call/token`, person().token).expect(404);
      advance(6 * 3_600_000);
      const late = await http('post', `/bookings/${bookingId}/call/token`, customer.token);
      expect(late.status).toBe(403);
      expect(late.body.error.code).toBe('CALL_NOT_ALLOWED');
    });
  });
});

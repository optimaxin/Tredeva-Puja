import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PII_CRYPTO } from '../src/common/crypto/pii-crypto.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { InMemoryWhatsappRepository } from '../src/modules/notifications/whatsapp/in-memory-whatsapp.repository.js';
import { RecordingWhatsappSender, WHATSAPP_SENDER } from '../src/modules/notifications/whatsapp/whatsapp.port.js';
import { WHATSAPP_REPOSITORY } from '../src/modules/notifications/whatsapp/whatsapp.repository.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Phase 12b WhatsApp over HTTP (production wiring, in-memory repositories, recording sender): consent endpoints, the
// webhook handshake and the raw-body signature path. Nothing here reaches Meta or a database.

const API = '/api/v1';
const SECRET = 'e2e-app-secret';
const VERIFY = 'e2e-verify-token';
let ipN = 0;
const freshIp = () => `10.12.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const sign = (raw: string) => `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;

describe('WhatsApp (e2e)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const verifier = new FakeTokenVerifier();
  const mem = createInMemoryIdentity();
  const notifications = new InMemoryNotificationsRepository(mem.store);
  const wa = new InMemoryWhatsappRepository(notifications);
  let seq = 0;

  beforeAll(async () => {
    const env = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_ACCESS_TOKEN: 'tok',
      WHATSAPP_PHONE_NUMBER_ID: '123',
      WHATSAPP_APP_SECRET: SECRET,
      WHATSAPP_VERIFY_TOKEN: VERIFY,
      WHATSAPP_TEMPLATES: JSON.stringify({ booking_completed: { name: 'booking_done_v1', params: ['code'] } }),
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(TOKEN_VERIFIER)
      .useValue(verifier)
      .overrideProvider(CLAIMS_WRITER)
      .useValue(verifier)
      .overrideProvider(USERS_REPOSITORY)
      .useValue(mem.users)
      .overrideProvider(ADDRESSES_REPOSITORY)
      .useValue(mem.addresses)
      .overrideProvider(FAMILY_MEMBERS_REPOSITORY)
      .useValue(mem.familyMembers)
      .overrideProvider(AUDIT_REPOSITORY)
      .useValue(mem.audit)
      .overrideProvider(NOTIFICATIONS_REPOSITORY)
      .useValue(notifications)
      .overrideProvider(WHATSAPP_REPOSITORY)
      .useValue(wa)
      .overrideProvider(WHATSAPP_SENDER)
      .useValue(new RecordingWhatsappSender())
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
    await app.init();
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
  });

  function person(verified = true) {
    const uid = `wa-${++seq}`;
    const u = mem.users.seedUser(uid, ['customer'], { displayName: 'Asha Verma', phoneHash: `ph-${seq}`, phoneEnc: 'enc', emailHash: `eh-${seq}` });
    if (verified) mem.store.users.find((x) => x.id === u.id)!.phoneVerifiedAt = new Date();
    verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }
  const me = (method: 'get' | 'put', token: string | null, body?: object) => {
    let r = request(server)[method](`${API}/me/whatsapp`).set('X-Forwarded-For', freshIp());
    if (token) r = r.set(bearer(token));
    return body ? r.send(body) : r;
  };

  describe('GET/PUT /me/whatsapp', () => {
    it('requires auth', async () => {
      await me('get', null).expect(401);
      await me('put', null, { optIn: true }).expect(401);
    });

    it('starts as none, opts in, opts out, and records each change', async () => {
      const p = person();
      expect((await me('get', p.token).expect(200)).body).toEqual({ available: true, hasVerifiedPhone: true, status: 'none', changedAt: null });
      const on = (await me('put', p.token, { optIn: true }).expect(200)).body;
      expect(on).toMatchObject({ status: 'opted_in', available: true });
      expect(typeof on.changedAt).toBe('string');
      expect((await me('put', p.token, { optIn: false }).expect(200)).body.status).toBe('opted_out');
      expect(wa.events.filter((e) => e.userId === p.id).map((e) => [e.status, e.source])).toEqual([
        ['opted_in', 'app'],
        ['opted_out', 'app'],
      ]);
    });

    it('refuses opt-in without an OTP-verified phone (409), but opt-out still works', async () => {
      const p = person(false);
      const r = await me('put', p.token, { optIn: true }).expect(409);
      expect(r.body.error.code).toBe('WHATSAPP_NEEDS_VERIFIED_PHONE');
      await me('put', p.token, { optIn: false }).expect(200);
    });

    it('is strict about the body', async () => {
      const p = person();
      await me('put', p.token, { optIn: 'yes' }).expect(400);
      await me('put', p.token, { optIn: true, extra: 1 }).expect(400);
      await me('put', p.token, {}).expect(400);
    });
  });

  describe('webhook', () => {
    const hook = () => request(server).post(`${API}/webhooks/whatsapp`).set('X-Forwarded-For', freshIp());

    it('GET handshake echoes the challenge only for the right verify token', async () => {
      const q = (token: string) =>
        request(server)
          .get(`${API}/webhooks/whatsapp`)
          .query({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '424242' })
          .set('X-Forwarded-For', freshIp());
      const ok = await q(VERIFY).expect(200);
      expect(ok.text).toBe('424242');
      expect(ok.headers['content-type']).toMatch(/text\/plain/);
      await q('wrong').expect(403);
      await request(server).get(`${API}/webhooks/whatsapp`).set('X-Forwarded-For', freshIp()).expect(403);
    });

    it('POST needs a valid signature over the exact bytes', async () => {
      const body = JSON.stringify({ entry: [] });
      await hook().set('Content-Type', 'application/json').send(body).expect(401);
      await hook().set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign('{"entry": []}')).send(body).expect(401);
      const ok = await hook().set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(body)).send(body).expect(200);
      expect(ok.body).toEqual({ status: 'ok' });
    });

    it('a signed STOP reply revokes consent for the matching number; an unknown number changes nothing', async () => {
      const p = person();
      await me('put', p.token, { optIn: true }).expect(200);
      // The users table is faked, so the phone -> user lookup is seeded with the app's own blind index.
      wa.phones.set(app.get(PII_CRYPTO, { strict: false }).phoneHash('+919876543210'), [p.id]);
      const reply = (from: string) =>
        JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, type: 'text', text: { body: 'STOP' } }] } }] }] });
      const send = (from: string) =>
        hook().set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(reply(from))).send(reply(from)).expect(200);
      await send('919999999999');
      expect((await me('get', p.token).expect(200)).body.status).toBe('opted_in');
      await send('919876543210');
      expect((await me('get', p.token).expect(200)).body.status).toBe('opted_out');
      expect(wa.events.filter((e) => e.userId === p.id).at(-1)).toMatchObject({ status: 'opted_out', source: 'whatsapp_reply' });
    });

    it('rejects a signed body that is not JSON with 400', async () => {
      const body = 'not json';
      await hook().set('Content-Type', 'text/plain').set('X-Hub-Signature-256', sign(body)).send(body).expect(400);
    });
  });

  describe('env validation', () => {
    const base = { APP_ENV: 'dev', NODE_ENV: 'test', LOG_LEVEL: 'silent' };
    it('is off by default and needs every credential when on', () => {
      expect(validateEnv(base).WHATSAPP_ENABLED).toBe(false);
      expect(() => validateEnv({ ...base, WHATSAPP_ENABLED: 'true' })).toThrow(/WHATSAPP_ACCESS_TOKEN/);
    });
    it('rejects a bad template map when on, ignores it when off', () => {
      const full = {
        ...base,
        WHATSAPP_ACCESS_TOKEN: 't',
        WHATSAPP_PHONE_NUMBER_ID: '1',
        WHATSAPP_APP_SECRET: 's',
        WHATSAPP_VERIFY_TOKEN: 'v',
      };
      expect(() => validateEnv({ ...full, WHATSAPP_ENABLED: 'true', WHATSAPP_TEMPLATES: '{"nope":{"name":"x"}}' })).toThrow(/WHATSAPP_TEMPLATES/);
      expect(() => validateEnv({ ...base, WHATSAPP_TEMPLATES: '{broken' })).not.toThrow();
    });
  });
});

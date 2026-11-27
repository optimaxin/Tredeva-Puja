import { Controller, type INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import type { VerifiedToken } from '../src/modules/auth/auth.types.js';
import { RequirePhoneVerified } from '../src/modules/auth/phone-verified.guard.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Production wiring (configureApp, global guards, filters, throttler) with a fake Firebase
// verifier and in-memory repositories: no Postgres, Redis or Firebase needed.

const API = '/api/v1';

interface Harness {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  verifier: FakeTokenVerifier;
  mem: ReturnType<typeof createInMemoryIdentity>;
}

/** Stand-in for a future booking endpoint: only the gate matters here. Registered by this test only. */
@Controller('test-bookings')
class StubBookingController {
  @Post()
  @RequirePhoneVerified()
  create() {
    return { booked: true };
  }
}

async function boot(rateLimitMax = '1000'): Promise<Harness> {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: rateLimitMax,
  });
  const verifier = new FakeTokenVerifier();
  const mem = createInMemoryIdentity();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [StubBookingController],
  })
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
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, mem };
}

let ipCounter = 0;
/** Each caller gets its own client IP so the 10/min /auth/session limit never leaks across tests. */
const freshIp = () => `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Identity API (e2e)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await boot();
  });
  afterAll(() => h.app.close());

  /** Signs in as a brand new Firebase user via POST /auth/session. */
  async function signUp(uid: string, claims: Partial<VerifiedToken> = {}) {
    h.verifier.issue(`tok-${uid}`, { uid, ...claims });
    const res = await request(h.server)
      .post(`${API}/auth/session`)
      .set(bearer(`tok-${uid}`))
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    return { token: `tok-${uid}`, me: res.body as { id: string; roles: string[] } };
  }

  /** Seeds an already-privileged user directly (bootstrap of the first admin is out of band). */
  function seedPrivileged(uid: string, roles: Parameters<typeof h.mem.users.seedUser>[1]) {
    const user = h.mem.users.seedUser(uid, roles);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: user.id };
  }

  describe('authentication', () => {
    it('no token -> 401 UNAUTHENTICATED in the error envelope', async () => {
      const res = await request(h.server)
        .get(`${API}/me`)
        .set('X-Request-Id', 'req-noauth')
        .expect(401);
      expect(res.body).toEqual({
        error: { code: 'UNAUTHENTICATED', message: expect.any(String), requestId: 'req-noauth' },
      });
    });

    it('every identity route is default-deny without a token', async () => {
      for (const [method, path] of [
        ['get', '/me'],
        ['patch', '/me'],
        ['get', '/me/addresses'],
        ['post', '/me/addresses'],
        ['get', '/me/family-members'],
        ['post', '/auth/session'],
        ['get', '/admin/users'],
        ['put', '/admin/users/00000000-0000-4000-8000-000000000000/roles/pandit'],
      ] as const) {
        const res = await request(h.server)
          [method](`${API}${path}`)
          .set('X-Forwarded-For', freshIp());
        expect(res.status, `${method} ${path}`).toBe(401);
      }
    });

    it('bad token -> 401 UNAUTHENTICATED', async () => {
      const res = await request(h.server).get(`${API}/me`).set(bearer('garbage')).expect(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('revoked token -> 401 TOKEN_REVOKED', async () => {
      h.verifier.issue('tok-revoked', { uid: 'fb-revoked' });
      h.verifier.revoke('tok-revoked');
      const res = await request(h.server).get(`${API}/me`).set(bearer('tok-revoked')).expect(401);
      expect(res.body.error.code).toBe('TOKEN_REVOKED');
    });

    it('missing Firebase credentials -> 503 AUTH_NOT_CONFIGURED on protected routes only', async () => {
      h.verifier.setConfigured(false);
      try {
        const res = await request(h.server).get(`${API}/me`).set(bearer('anything')).expect(503);
        expect(res.body.error.code).toBe('AUTH_NOT_CONFIGURED');
        await request(h.server).get(`${API}/meta`).expect(200);
        await request(h.server).get('/health/live').expect(200);
      } finally {
        h.verifier.setConfigured(true);
      }
    });

    it('health, meta, docs and metrics stay public', async () => {
      await request(h.server).get('/health/live').expect(200);
      await request(h.server).get(`${API}/meta`).expect(200);
      await request(h.server).get('/api/docs-json').expect(200);
      await request(h.server).get('/metrics').expect(200);
    });
  });

  describe('POST /auth/session and /me', () => {
    it('email+password can log in but never creates an account (PASSWORD_SIGNUP_DISABLED)', async () => {
      h.verifier.issue('tok-pw-new', {
        uid: 'fb-pw-new',
        email: 'new@example.com',
        signInProvider: 'password',
      });
      const before = h.mem.store.users.length;
      const res = await request(h.server)
        .post(`${API}/auth/session`)
        .set(bearer('tok-pw-new'))
        .set('X-Forwarded-For', freshIp())
        .expect(403);
      expect(res.body.error).toMatchObject({ code: 'PASSWORD_SIGNUP_DISABLED' });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(h.mem.store.users).toHaveLength(before);
      expect(h.mem.store.users.some((u) => u.firebaseUid === 'fb-pw-new')).toBe(false);
      expect(h.verifier.claimWrites.some((c) => c.firebaseUid === 'fb-pw-new')).toBe(false);
      // and the account still does not exist afterwards
      await request(h.server).get(`${API}/me`).set(bearer('tok-pw-new')).expect(404);
    });

    it('an existing user (admin-created login) signs in with email+password: 200 and no duplicate row', async () => {
      const seeded = h.mem.users.seedUser('fb-pw-old', ['customer', 'pandit']);
      h.verifier.issue('tok-pw-old', { uid: 'fb-pw-old', signInProvider: 'password' });
      const count = h.mem.store.users.length;
      const res = await request(h.server)
        .post(`${API}/auth/session`)
        .set(bearer('tok-pw-old'))
        .set('X-Forwarded-For', freshIp())
        .expect(200);
      expect(res.body.id).toBe(seeded.id);
      expect(res.body.roles).toEqual(expect.arrayContaining(['customer', 'pandit']));
      expect(h.mem.store.users).toHaveLength(count);
    });

    it.each(['google.com', 'phone'])('a %s sign-in still creates the account', async (provider) => {
      const uid = `fb-prov-${provider}`;
      const { me } = await signUp(uid, { signInProvider: provider });
      expect(me.roles).toEqual(['customer']);
    });

    it('GET /me before /auth/session -> 404 USER_NOT_FOUND', async () => {
      h.verifier.issue('tok-early', { uid: 'fb-early' });
      const res = await request(h.server).get(`${API}/me`).set(bearer('tok-early')).expect(404);
      expect(res.body.error.code).toBe('USER_NOT_FOUND');
    });

    it('first call creates the user (customer), is no-store, and mirrors claims; second is idempotent', async () => {
      h.verifier.issue('tok-asha', {
        uid: 'fb-asha',
        email: 'Asha@Example.com',
        phoneNumber: '+919876543210',
        phoneVerified: true,
        name: 'Asha Rao',
      });
      const ip = freshIp();
      const first = await request(h.server)
        .post(`${API}/auth/session`)
        .set(bearer('tok-asha'))
        .set('X-Forwarded-For', ip)
        .expect(200);
      expect(first.headers['cache-control']).toBe('no-store');
      expect(first.body).toMatchObject({
        firebaseUid: 'fb-asha',
        displayName: 'Asha Rao',
        email: 'Asha@Example.com',
        phone: '+919876543210',
        locale: 'en',
        roles: ['customer'],
      });
      expect(first.body.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(h.verifier.claimWrites.filter((c) => c.firebaseUid === 'fb-asha')).toEqual([
        { firebaseUid: 'fb-asha', roles: ['customer'] },
      ]);

      const second = await request(h.server)
        .post(`${API}/auth/session`)
        .set(bearer('tok-asha'))
        .set('X-Forwarded-For', ip)
        .expect(200);
      expect(second.body.id).toBe(first.body.id);
      expect(h.mem.store.users.filter((u) => u.firebaseUid === 'fb-asha')).toHaveLength(1);

      // PII is encrypted at rest.
      const stored = h.mem.store.users.find((u) => u.firebaseUid === 'fb-asha')!;
      expect(stored.emailEnc).toMatch(/^v1:/);
      expect(JSON.stringify(stored)).not.toContain('9876543210');

      const me = await request(h.server).get(`${API}/me`).set(bearer('tok-asha')).expect(200);
      expect(me.headers['cache-control']).toBe('no-store');
      expect(me.body.id).toBe(first.body.id);
    });

    it('PATCH /me updates profile; bad input -> 400 VALIDATION_ERROR envelope', async () => {
      const { token } = await signUp('fb-patch');
      const ok = await request(h.server)
        .patch(`${API}/me`)
        .set(bearer(token))
        .send({ displayName: 'Meera', locale: 'hi' })
        .expect(200);
      expect(ok.body).toMatchObject({ displayName: 'Meera', locale: 'hi' });

      const bad = await request(h.server)
        .patch(`${API}/me`)
        .set(bearer(token))
        .set('X-Request-Id', 'req-bad')
        .send({ displayName: '', locale: 'fr' })
        .expect(400);
      expect(bad.body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        requestId: 'req-bad',
      });
      expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
        'displayName',
        'locale',
      ]);
      await request(h.server).patch(`${API}/me`).set(bearer(token)).send({}).expect(400);
      await request(h.server)
        .patch(`${API}/me`)
        .set(bearer(token))
        .send({ roles: ['admin'] })
        .expect(400);
    });

    it('/auth/session is rate limited to 10 per minute per IP', async () => {
      const limited = await boot();
      try {
        limited.verifier.issue('t', { uid: 'fb-rl' });
        for (let i = 0; i < 10; i++) {
          await request(limited.server).post(`${API}/auth/session`).set(bearer('t')).expect(200);
        }
        const res = await request(limited.server)
          .post(`${API}/auth/session`)
          .set(bearer('t'))
          .expect(429);
        expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
        expect(res.headers['retry-after']).toBeDefined();
      } finally {
        await limited.app.close();
      }
    });
  });

  describe('addresses', () => {
    const valid = {
      label: 'Home',
      line1: '12 MG Road',
      line2: 'Flat 4',
      landmark: 'Near the temple',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      latitude: 18.52,
      longitude: 73.85,
    };

    it('CRUD with default handling, encrypted at rest', async () => {
      const { token } = await signUp('fb-addr');
      const a = await request(h.server)
        .post(`${API}/me/addresses`)
        .set(bearer(token))
        .send(valid)
        .expect(201);
      expect(a.body).toMatchObject({ ...valid, isDefault: true });
      const b = await request(h.server)
        .post(`${API}/me/addresses`)
        .set(bearer(token))
        .send({ ...valid, label: 'Office', isDefault: true })
        .expect(201);
      expect(b.body.isDefault).toBe(true);

      let list = await request(h.server).get(`${API}/me/addresses`).set(bearer(token)).expect(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(
        list.body.items.map((x: { label: string; isDefault: boolean }) => [x.label, x.isDefault]),
      ).toEqual([
        ['Home', false],
        ['Office', true],
      ]);

      expect(JSON.stringify(h.mem.store.addresses)).not.toContain('MG Road');

      await request(h.server)
        .patch(`${API}/me/addresses/${a.body.id}`)
        .set(bearer(token))
        .send({ isDefault: true, landmark: null })
        .expect(200);
      list = await request(h.server).get(`${API}/me/addresses`).set(bearer(token)).expect(200);
      expect(list.body.items.map((x: { isDefault: boolean }) => x.isDefault)).toEqual([
        true,
        false,
      ]);
      expect(list.body.items[0].landmark).toBeNull();

      await request(h.server)
        .delete(`${API}/me/addresses/${a.body.id}`)
        .set(bearer(token))
        .expect(204);
      list = await request(h.server).get(`${API}/me/addresses`).set(bearer(token)).expect(200);
      expect(list.body.items).toMatchObject([{ id: b.body.id, isDefault: true }]);
    });

    it("another user's address id -> 404 ADDRESS_NOT_FOUND (never 403)", async () => {
      const alice = await signUp('fb-alice');
      const bob = await signUp('fb-bob');
      const created = await request(h.server)
        .post(`${API}/me/addresses`)
        .set(bearer(alice.token))
        .send(valid)
        .expect(201);
      const patch = await request(h.server)
        .patch(`${API}/me/addresses/${created.body.id}`)
        .set(bearer(bob.token))
        .send({ label: 'Mine now' })
        .expect(404);
      expect(patch.body.error.code).toBe('ADDRESS_NOT_FOUND');
      const del = await request(h.server)
        .delete(`${API}/me/addresses/${created.body.id}`)
        .set(bearer(bob.token))
        .expect(404);
      expect(del.body.error.code).toBe('ADDRESS_NOT_FOUND');
      const list = await request(h.server)
        .get(`${API}/me/addresses`)
        .set(bearer(alice.token))
        .expect(200);
      expect(list.body.items[0].label).toBe('Home');
    });

    it('validation errors -> 400 VALIDATION_ERROR with details', async () => {
      const { token } = await signUp('fb-addr-bad');
      const res = await request(h.server)
        .post(`${API}/me/addresses`)
        .set(bearer(token))
        .send({ ...valid, pincode: '012345', latitude: 200 })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const paths = res.body.error.details.map((d: { path: string }) => d.path);
      expect(paths).toEqual(expect.arrayContaining(['pincode', 'latitude']));
      const badId = await request(h.server)
        .delete(`${API}/me/addresses/not-a-uuid`)
        .set(bearer(token))
        .expect(400);
      expect(badId.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('21st address -> 409 ADDRESS_LIMIT', async () => {
      const { token } = await signUp('fb-addr-limit');
      for (let i = 0; i < 20; i++) {
        await request(h.server)
          .post(`${API}/me/addresses`)
          .set(bearer(token))
          .send({ ...valid, label: `A${i}` })
          .expect(201);
      }
      const res = await request(h.server)
        .post(`${API}/me/addresses`)
        .set(bearer(token))
        .send(valid)
        .expect(409);
      expect(res.body.error.code).toBe('ADDRESS_LIMIT');
    });
  });

  describe('family members', () => {
    it('CRUD, ownership 404 and validation', async () => {
      const alice = await signUp('fb-fam-alice');
      const bob = await signUp('fb-fam-bob');
      const created = await request(h.server)
        .post(`${API}/me/family-members`)
        .set(bearer(alice.token))
        .send({ name: 'Ram', relation: 'father', gotra: 'Kashyap', dateOfBirth: '1960-05-01' })
        .expect(201);
      expect(created.body).toMatchObject({
        name: 'Ram',
        relation: 'father',
        gotra: 'Kashyap',
        dateOfBirth: '1960-05-01',
        nakshatra: null,
      });
      await request(h.server)
        .patch(`${API}/me/family-members/${created.body.id}`)
        .set(bearer(alice.token))
        .send({ nakshatra: 'Rohini' })
        .expect(200);
      const nf = await request(h.server)
        .patch(`${API}/me/family-members/${created.body.id}`)
        .set(bearer(bob.token))
        .send({ name: 'x' })
        .expect(404);
      expect(nf.body.error.code).toBe('FAMILY_MEMBER_NOT_FOUND');
      await request(h.server)
        .delete(`${API}/me/family-members/${created.body.id}`)
        .set(bearer(bob.token))
        .expect(404);

      const bad = await request(h.server)
        .post(`${API}/me/family-members`)
        .set(bearer(alice.token))
        .send({ name: 'X', relation: 'cousin', dateOfBirth: '2999-01-01' })
        .expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');

      const list = await request(h.server)
        .get(`${API}/me/family-members`)
        .set(bearer(alice.token))
        .expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0].nakshatra).toBe('Rohini');
      await request(h.server)
        .delete(`${API}/me/family-members/${created.body.id}`)
        .set(bearer(alice.token))
        .expect(204);
    });
  });

  describe('admin', () => {
    it('customer hitting /admin -> 403 FORBIDDEN (also for mutations)', async () => {
      const { token, me } = await signUp('fb-customer');
      const list = await request(h.server).get(`${API}/admin/users`).set(bearer(token)).expect(403);
      expect(list.body.error.code).toBe('FORBIDDEN');
      await request(h.server)
        .put(`${API}/admin/users/${me.id}/roles/pandit`)
        .set(bearer(token))
        .expect(403);
      expect(h.mem.store.audit).toHaveLength(0);
    });

    it('a pandit or temple_admin is not an admin', async () => {
      const p = seedPrivileged('fb-pandit-only', ['customer', 'pandit', 'temple_admin']);
      await request(h.server).get(`${API}/admin/users`).set(bearer(p.token)).expect(403);
    });

    it('admin lists users with masked PII and cursor pagination', async () => {
      const admin = seedPrivileged('fb-admin-list', ['customer', 'admin']);
      h.verifier.issue('tok-pii', {
        uid: 'fb-pii',
        email: 'secret.person@example.com',
        phoneNumber: '+919812345678',
        phoneVerified: true,
      });
      await request(h.server)
        .post(`${API}/auth/session`)
        .set(bearer('tok-pii'))
        .set('X-Forwarded-For', freshIp())
        .expect(200);

      const all: Array<{ id: string; email: string | null; phone: string | null }> = [];
      let cursor: string | null = null;
      do {
        const res: request.Response = await request(h.server)
          .get(`${API}/admin/users`)
          .query({ limit: 2, ...(cursor ? { cursor } : {}) })
          .set(bearer(admin.token))
          .expect(200);
        all.push(...res.body.items);
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(new Set(all.map((u) => u.id)).size).toBe(all.length);
      const row = all.find((u) => u.email?.endsWith('@example.com'))!;
      expect(row.email).toBe('s***@example.com');
      expect(row.phone).toBe('+91******5678');
      const raw = JSON.stringify(all);
      expect(raw).not.toContain('secret.person');
      expect(raw).not.toContain('9812345678');

      const byRole = await request(h.server)
        .get(`${API}/admin/users`)
        .query({ role: 'admin' })
        .set(bearer(admin.token))
        .expect(200);
      expect(byRole.body.items.map((u: { id: string }) => u.id)).toContain(admin.id);
      await request(h.server)
        .get(`${API}/admin/users`)
        .query({ role: 'wizard' })
        .set(bearer(admin.token))
        .expect(400);
      const badCursor = await request(h.server)
        .get(`${API}/admin/users`)
        .query({ cursor: '%%%' })
        .set(bearer(admin.token));
      expect(badCursor.status).toBe(400);
    });

    it('admin grants pandit: roles updated, claims mirrored, audit row written', async () => {
      const admin = seedPrivileged('fb-admin-grant', ['customer', 'admin']);
      const target = await signUp('fb-target', { email: 'target@example.com' });
      const before = h.mem.store.audit.length;

      const res = await request(h.server)
        .put(`${API}/admin/users/${target.me.id}/roles/pandit`)
        .set(bearer(admin.token))
        .set('X-Request-Id', 'req-grant')
        .set('X-Forwarded-For', '198.51.100.7')
        .expect(200);
      expect(res.body).toEqual({ roles: ['customer', 'pandit'] });
      expect(res.headers['cache-control']).toBe('no-store');

      const me = await request(h.server).get(`${API}/me`).set(bearer(target.token)).expect(200);
      expect(me.body.roles).toEqual(['customer', 'pandit']);
      expect(h.verifier.claimWrites.at(-1)).toEqual({
        firebaseUid: 'fb-target',
        roles: ['customer', 'pandit'],
      });

      expect(h.mem.store.audit).toHaveLength(before + 1);
      expect(h.mem.store.audit.at(-1)).toEqual({
        actorUserId: admin.id,
        action: 'user.role.grant',
        targetType: 'user',
        targetId: target.me.id,
        before: { roles: ['customer'] },
        after: { roles: ['customer', 'pandit'], granted: 'pandit' },
        requestId: 'req-grant',
        ip: '198.51.100.7',
      });
      expect(JSON.stringify(h.mem.store.audit)).not.toContain('target@example.com');

      const revoke = await request(h.server)
        .delete(`${API}/admin/users/${target.me.id}/roles/pandit`)
        .set(bearer(admin.token))
        .expect(200);
      expect(revoke.body).toEqual({ roles: ['customer'] });
      expect(h.mem.store.audit.at(-1)).toMatchObject({ action: 'user.role.revoke' });
      expect(h.mem.store.audit).toHaveLength(before + 2);
    });

    it('role change and audit row are atomic: a failing audit insert leaves roles unchanged', async () => {
      const admin = seedPrivileged('fb-admin-atomic', ['customer', 'admin']);
      const target = await signUp('fb-atomic-target');
      const auditBefore = h.mem.store.audit.length;
      const claimsBefore = h.verifier.claimWrites.length;

      h.mem.store.auditFault = new Error('audit store down');
      try {
        const res = await request(h.server)
          .put(`${API}/admin/users/${target.me.id}/roles/pandit`)
          .set(bearer(admin.token))
          .expect(500);
        expect(res.body.error.code).not.toBe('AUDIT_WRITE_FAILED');
      } finally {
        h.mem.store.auditFault = null;
      }
      expect(await h.mem.users.getRoles(target.me.id)).toEqual(['customer']);
      expect(h.mem.store.audit).toHaveLength(auditBefore);
      expect(h.verifier.claimWrites).toHaveLength(claimsBefore);

      // Same for revoke: grant for real, then fail the revoke's audit.
      await request(h.server)
        .put(`${API}/admin/users/${target.me.id}/roles/pandit`)
        .set(bearer(admin.token))
        .expect(200);
      h.mem.store.auditFault = new Error('audit store down');
      try {
        await request(h.server)
          .delete(`${API}/admin/users/${target.me.id}/roles/pandit`)
          .set(bearer(admin.token))
          .expect(500);
      } finally {
        h.mem.store.auditFault = null;
      }
      expect(await h.mem.users.getRoles(target.me.id)).toEqual(['customer', 'pandit']);
      expect(h.mem.store.audit).toHaveLength(auditBefore + 1);
    });

    it('writes exactly one audit row per grant/revoke (no interceptor duplicate), also for no-ops', async () => {
      const admin = seedPrivileged('fb-admin-once', ['customer', 'admin']);
      const target = await signUp('fb-once-target');
      const before = h.mem.store.audit.length;
      const call = (method: 'put' | 'delete') =>
        request(h.server)
          [method](`${API}/admin/users/${target.me.id}/roles/temple_admin`)
          .set(bearer(admin.token))
          .expect(200);
      await call('put');
      expect(h.mem.store.audit).toHaveLength(before + 1);
      await call('put');
      expect(h.mem.store.audit).toHaveLength(before + 2);
      await call('delete');
      await call('delete');
      expect(h.mem.store.audit.slice(before).map((a) => a.action)).toEqual([
        'user.role.grant',
        'user.role.grant',
        'user.role.revoke',
        'user.role.revoke',
      ]);
    });

    it('GET /admin routes are not audited, failed mutations are not audited', async () => {
      const admin = seedPrivileged('fb-admin-noaudit', ['customer', 'admin']);
      const before = h.mem.store.audit.length;
      await request(h.server).get(`${API}/admin/users`).set(bearer(admin.token)).expect(200);
      await request(h.server)
        .put(`${API}/admin/users/00000000-0000-4000-8000-000000000000/roles/pandit`)
        .set(bearer(admin.token))
        .expect(404);
      expect(h.mem.store.audit).toHaveLength(before);
    });

    it('only a super_admin can grant admin/super_admin', async () => {
      const admin = seedPrivileged('fb-admin-escalate', ['customer', 'admin']);
      const root = seedPrivileged('fb-root', ['customer', 'super_admin']);
      const target = await signUp('fb-promote-me');
      const before = h.mem.store.audit.length;

      for (const role of ['admin', 'super_admin']) {
        const denied = await request(h.server)
          .put(`${API}/admin/users/${target.me.id}/roles/${role}`)
          .set(bearer(admin.token))
          .expect(403);
        expect(denied.body.error.code).toBe('FORBIDDEN');
      }
      expect(h.mem.store.audit).toHaveLength(before);

      const ok = await request(h.server)
        .put(`${API}/admin/users/${target.me.id}/roles/admin`)
        .set(bearer(root.token))
        .expect(200);
      expect(ok.body.roles).toEqual(['customer', 'admin']);
      expect(h.mem.store.audit).toHaveLength(before + 1);

      // The promoted user can now use admin routes (roles are re-read from the DB per request).
      await request(h.server).get(`${API}/admin/users`).set(bearer(target.token)).expect(200);
      // ... but an admin cannot take admin away from them.
      await request(h.server)
        .delete(`${API}/admin/users/${target.me.id}/roles/admin`)
        .set(bearer(admin.token))
        .expect(403);
      // A super_admin can, and access disappears immediately.
      await request(h.server)
        .delete(`${API}/admin/users/${target.me.id}/roles/admin`)
        .set(bearer(root.token))
        .expect(200);
      await request(h.server).get(`${API}/admin/users`).set(bearer(target.token)).expect(403);
    });

    it('protects customer and a super_admin removing their own super_admin', async () => {
      const root = seedPrivileged('fb-root-self', ['customer', 'super_admin']);
      const self = await request(h.server)
        .delete(`${API}/admin/users/${root.id}/roles/super_admin`)
        .set(bearer(root.token))
        .expect(403);
      expect(self.body.error.code).toBe('FORBIDDEN');
      await request(h.server)
        .delete(`${API}/admin/users/${root.id}/roles/customer`)
        .set(bearer(root.token))
        .expect(403);
      const me = await request(h.server).get(`${API}/me`).set(bearer(root.token)).expect(200);
      expect(me.body.roles).toEqual(['customer', 'super_admin']);
    });

    it('validates role and id params', async () => {
      const admin = seedPrivileged('fb-admin-params', ['customer', 'admin']);
      await request(h.server)
        .put(`${API}/admin/users/00000000-0000-4000-8000-000000000000/roles/wizard`)
        .set(bearer(admin.token))
        .expect(400);
      const res = await request(h.server)
        .put(`${API}/admin/users/not-a-uuid/roles/pandit`)
        .set(bearer(admin.token))
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  it('documents the identity routes and bearer auth in OpenAPI', async () => {
    const res = await request(h.server).get('/api/docs-json').expect(200);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        `${API}/auth/session`,
        `${API}/me`,
        `${API}/me/addresses`,
        `${API}/me/addresses/{id}`,
        `${API}/me/family-members`,
        `${API}/admin/users`,
        `${API}/admin/users/{id}/roles/{role}`,
      ]),
    );
    expect(res.body.components.securitySchemes.bearer).toBeDefined();
    const post = res.body.paths[`${API}/me/addresses`].post;
    expect(post.requestBody.content['application/json'].schema.properties.pincode).toBeDefined();
  });
});

describe('Verified phone gate (e2e)', () => {
  let h: Harness;
  const PHONE = '+919876543210';

  beforeAll(async () => {
    h = await boot();
  });
  afterAll(() => h.app.close());

  const post = (path: string, token?: string) => {
    const req = request(h.server).post(`${API}${path}`).set('X-Forwarded-For', freshIp());
    return token ? req.set(bearer(token)) : req;
  };
  const signUp = async (uid: string, claims: Record<string, unknown> = {}) => {
    h.verifier.issue(`tok-${uid}`, { uid, ...claims });
    const res = await post('/auth/session', `tok-${uid}`).expect(200);
    return { token: `tok-${uid}`, me: res.body as Record<string, unknown> };
  };
  const getMe = async (token: string) =>
    (await request(h.server).get(`${API}/me`).set(bearer(token)).expect(200)).body as Record<
      string,
      unknown
    >;

  it('google user: Me shows unverified, the gated route answers 403 PHONE_NOT_VERIFIED', async () => {
    const { token, me } = await signUp('g-1', { email: 'g1@b.in' });
    expect(me).toMatchObject({ phoneVerified: false, phoneVerifiedAt: null, phone: null });
    const res = await post('/test-bookings', token).expect(403);
    expect(res.body.error).toMatchObject({
      code: 'PHONE_NOT_VERIFIED',
      message: 'Verify your phone number to book a puja',
    });
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('verify with a linked-phone token unlocks the gate; later calls need nothing more', async () => {
    const { token } = await signUp('g-2', { email: 'g2@b.in' });
    await post('/test-bookings', token).expect(403);

    // Client links a phone, refreshes its ID token: the same uid now arrives with an OTP-backed phone.
    h.verifier.issue('tok-g-2-linked', {
      uid: 'g-2',
      email: 'g2@b.in',
      phoneNumber: PHONE,
      phoneVerified: true,
    });
    const verified = await post('/me/phone/verify', 'tok-g-2-linked').expect(200);
    expect(verified.headers['cache-control']).toMatch(/no-store/);
    expect(verified.body).toMatchObject({ phoneVerified: true, phone: PHONE });
    expect(new Date(verified.body.phoneVerifiedAt as string).toISOString()).toBe(
      verified.body.phoneVerifiedAt,
    );

    // Even with the OLD token (no phone claim) the stored fact is what counts.
    await post('/test-bookings', token).expect(201);
    await post('/test-bookings', token).expect(201);
    expect(await getMe(token)).toMatchObject({
      phoneVerified: true,
      phoneVerifiedAt: verified.body.phoneVerifiedAt,
    });

    // Idempotent: repeating keeps the earliest timestamp.
    const again = await post('/me/phone/verify', 'tok-g-2-linked').expect(200);
    expect(again.body.phoneVerifiedAt).toBe(verified.body.phoneVerifiedAt);
  });

  it('phone sign-up user is verified straight away and passes the gate', async () => {
    const { token, me } = await signUp('p-1', { phoneNumber: PHONE, phoneVerified: true });
    expect(me).toMatchObject({ phoneVerified: true, phone: PHONE });
    await post('/test-bookings', token).expect(201);
  });

  it('a phone claim that is not OTP-backed does not verify (session or verify endpoint)', async () => {
    const { token, me } = await signUp('g-3', { phoneNumber: PHONE, phoneVerified: false });
    expect(me).toMatchObject({ phoneVerified: false, phone: null });
    const res = await post('/me/phone/verify', token).expect(400);
    expect(res.body.error.code).toBe('PHONE_TOKEN_MISSING');
    await post('/test-bookings', token).expect(403);
  });

  it('401 without a token, 404 USER_NOT_FOUND before /auth/session', async () => {
    await post('/me/phone/verify').expect(401);
    await post('/test-bookings').expect(401);
    h.verifier.issue('tok-nosession', {
      uid: 'nosession',
      phoneNumber: PHONE,
      phoneVerified: true,
    });
    const res = await post('/me/phone/verify', 'tok-nosession').expect(404);
    expect(res.body.error.code).toBe('USER_NOT_FOUND');
    // A valid token with no profile yet is "not verified" for the gate, never a 500.
    const gated = await post('/test-bookings', 'tok-nosession').expect(403);
    expect(gated.body.error.code).toBe('PHONE_NOT_VERIFIED');
  });

  it('POST /me/phone/verify is rate limited to 10/min per IP', async () => {
    const { token } = await signUp('g-rl');
    const ip = freshIp();
    const call = () =>
      request(h.server)
        .post(`${API}/me/phone/verify`)
        .set(bearer(token))
        .set('X-Forwarded-For', ip);
    for (let i = 0; i < 10; i++) await call().expect(400);
    await call().expect(429);
  });

  it('nothing edits phone_verified_at: PATCH /me rejects it, other updates and admin role changes keep it', async () => {
    const { token, me } = await signUp('p-2', { phoneNumber: PHONE, phoneVerified: true });
    const stamp = me.phoneVerifiedAt;
    for (const body of [
      { phoneVerifiedAt: null },
      { phoneVerified: false },
      { phone: '+911111111111' },
    ]) {
      await request(h.server).patch(`${API}/me`).set(bearer(token)).send(body).expect(400);
    }
    await request(h.server)
      .patch(`${API}/me`)
      .set(bearer(token))
      .send({ displayName: 'Renamed' })
      .expect(200);

    const root = h.mem.users.seedUser('fb-root-phone', ['customer', 'super_admin']);
    h.verifier.issue('tok-root-phone', { uid: 'fb-root-phone' });
    await request(h.server)
      .put(`${API}/admin/users/${me.id as string}/roles/pandit`)
      .set(bearer('tok-root-phone'))
      .expect(200);
    await request(h.server)
      .delete(`${API}/admin/users/${me.id as string}/roles/pandit`)
      .set(bearer('tok-root-phone'))
      .expect(200);
    expect(root.id).toBeDefined();

    expect(await getMe(token)).toMatchObject({ phoneVerified: true, phoneVerifiedAt: stamp });
    // A later session whose token lost the phone does not clear it either.
    h.verifier.issue('tok-p-2-nophone', { uid: 'p-2' });
    const later = await post('/auth/session', 'tok-p-2-nophone').expect(200);
    expect(later.body).toMatchObject({ phoneVerified: true, phoneVerifiedAt: stamp });
  });

  it('documents POST /me/phone/verify and the new Me fields in OpenAPI', async () => {
    const res = await request(h.server).get('/api/docs-json').expect(200);
    const op = res.body.paths[`${API}/me/phone/verify`].post;
    const schema = op.responses['200'].content['application/json'].schema;
    expect(schema.properties.phoneVerified).toMatchObject({ type: 'boolean' });
    expect(schema.properties.phoneVerifiedAt).toBeDefined();
    expect(schema.required).toEqual(expect.arrayContaining(['phoneVerified', 'phoneVerifiedAt']));
    expect(op.responses['400']).toBeDefined();
  });
});

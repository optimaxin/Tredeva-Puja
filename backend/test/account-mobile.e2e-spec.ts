import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { ACCOUNT_DELETION_REPOSITORY } from '../src/modules/account/account-deletion.repository.js';
import { IDENTITY_REVOKER, RecordingIdentityRevoker } from '../src/modules/account/identity-revoker.js';
import { InMemoryAccountDeletionRepository } from '../src/modules/account/testing/in-memory.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { NOTIFICATIONS_REPOSITORY } from '../src/modules/notifications/repositories/notifications.repository.js';
import { InMemoryNotificationsRepository } from '../src/modules/notifications/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Phase 11 mobile backend support over HTTP (production wiring, in-memory repositories): DELETE /me, push-token
// platforms, GET /meta policy and the location-batch route's gates. The batch's tracking logic is unit tested in
// tracking-batch.spec.ts. Nothing here reaches a database.

const API = '/api/v1';
let ipN = 0;
const freshIp = () => `10.7.${Math.floor(ipN / 250)}.${(ipN++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Mobile backend support (e2e)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const verifier = new FakeTokenVerifier();
  const mem = createInMemoryIdentity();
  const deletion = new InMemoryAccountDeletionRepository(mem.store);
  const revoker = new RecordingIdentityRevoker();
  const notifications = new InMemoryNotificationsRepository(mem.store);
  let seq = 0;

  beforeAll(async () => {
    const env = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      MIN_APP_VERSION_ANDROID: '1.4.0',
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
      .overrideProvider(ACCOUNT_DELETION_REPOSITORY)
      .useValue(deletion)
      .overrideProvider(IDENTITY_REVOKER)
      .useValue(revoker)
      .overrideProvider(NOTIFICATIONS_REPOSITORY)
      .useValue(notifications)
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
    await app.init();
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
  });

  const call = (method: 'get' | 'post' | 'delete', path: string, token: string | null, body?: object) => {
    let r = request(server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    if (token) r = r.set(bearer(token));
    return body ? r.send(body) : r;
  };

  function person(roles: ('customer' | 'pandit' | 'admin')[] = ['customer']) {
    const uid = `mob-${++seq}`;
    const u = mem.users.seedUser(uid, roles, { displayName: 'Asha Verma', phoneHash: `ph-${seq}`, phoneEnc: 'enc', emailHash: `eh-${seq}` });
    verifier.issue(`tok-${uid}`, { uid });
    return { uid, token: `tok-${uid}`, id: u.id };
  }

  describe('GET /meta', () => {
    it('serves the app version policy', async () => {
      const r = await call('get', '/meta', null).expect(200);
      expect(r.body.apps).toEqual({
        android: { minVersion: '1.4.0', storeUrl: null },
        ios: { minVersion: null, storeUrl: null },
      });
    });
  });

  describe('POST/DELETE /me/push-tokens', () => {
    const token = (n: number) => `ExponentPushToken[${String(n).padStart(22, 'x')}]`;

    it('accepts web, android and ios and stores the platform; rejects anything else', async () => {
      const u = person();
      await call('post', '/me/push-tokens', u.token, { token: token(1), platform: 'android' }).expect(204);
      await call('post', '/me/push-tokens', u.token, { token: token(2), platform: 'ios' }).expect(204);
      await call('post', '/me/push-tokens', u.token, { token: 'w'.repeat(40), platform: 'web' }).expect(204);
      await call('post', '/me/push-tokens', u.token, { token: token(3), platform: 'windows' }).expect(400);
      await call('post', '/me/push-tokens', u.token, { token: token(3) }).expect(400);
      const mine = notifications.tokens.filter((t) => t.userId === u.id);
      expect(mine.map((t) => t.platform).sort()).toEqual(['android', 'ios', 'web']);
      await call('delete', '/me/push-tokens', u.token, { token: token(1) }).expect(204);
      expect(notifications.tokens.filter((t) => t.userId === u.id)).toHaveLength(2);
    });

    it('requires auth', async () => {
      await call('post', '/me/push-tokens', null, { token: token(1), platform: 'ios' }).expect(401);
    });
  });

  describe('POST /pandit/jobs/:bookingId/locations (gates)', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const body = { points: [{ lat: 12.9, lng: 77.5, recordedAt: new Date().toISOString() }] };

    it('requires auth and the pandit role', async () => {
      await call('post', `/pandit/jobs/${id}/locations`, null, body).expect(401);
      await call('post', `/pandit/jobs/${id}/locations`, person(['customer']).token, body).expect(403);
    });

    it('validates the id and the strict body', async () => {
      const p = person(['customer', 'pandit']);
      await call('post', '/pandit/jobs/not-a-uuid/locations', p.token, body).expect(400);
      await call('post', `/pandit/jobs/${id}/locations`, p.token, { points: [] }).expect(400);
      await call('post', `/pandit/jobs/${id}/locations`, p.token, { ...body, extra: 1 }).expect(400);
    });
  });

  describe('DELETE /me', () => {
    it('requires auth and the literal confirmation body', async () => {
      await call('delete', '/me', null, { confirm: 'DELETE' }).expect(401);
      const u = person();
      await call('delete', '/me', u.token, {}).expect(400);
      await call('delete', '/me', u.token, { confirm: 'yes' }).expect(400);
      await call('delete', '/me', u.token, { confirm: 'DELETE', extra: 1 }).expect(400);
    });

    it('blocks while something is unsettled, with a specific code, and changes nothing', async () => {
      const cases = [
        [{ activeBookings: 1 }, 'ACCOUNT_HAS_ACTIVE_BOOKINGS'],
        [{ openSubscriptions: 1 }, 'ACCOUNT_HAS_OPEN_SUBSCRIPTION'],
        [{ pendingPayouts: 2 }, 'ACCOUNT_HAS_PENDING_PAYOUTS'],
      ] as const;
      for (const [blockers, code] of cases) {
        const u = person();
        deletion.blockers.set(u.id, blockers);
        const r = await call('delete', '/me', u.token, { confirm: 'DELETE' }).expect(409);
        expect(r.body.error.code).toBe(code);
        expect(mem.store.users.find((x) => x.id === u.id)?.displayName).toBe('Asha Verma');
      }
      expect(revoker.revoked).toHaveLength(0);
    });

    it('refuses staff accounts', async () => {
      const a = person(['customer', 'admin']);
      const r = await call('delete', '/me', a.token, { confirm: 'DELETE' }).expect(403);
      expect(r.body.error.code).toBe('ACCOUNT_DELETION_NOT_ALLOWED');
    });

    it('anonymises, deletes personal rows, revokes the identity, audits, and the old token stops working', async () => {
      const u = person(['customer', 'pandit']);
      mem.store.addresses.push({
        id: 'a1', userId: u.id, label: 'Home', line1Enc: 'x', line2Enc: null, landmarkEnc: null, city: 'Bengaluru',
        state: 'KA', pincode: '560001', latitude: null, longitude: null, isDefault: true, createdAt: new Date(),
      });
      deletion.documents.set(u.id, ['kyc/aadhaar.png']);
      await call('post', '/me/push-tokens', u.token, { token: 'z'.repeat(30), platform: 'ios' }).expect(204);

      const r = await call('delete', '/me', u.token, { confirm: 'DELETE' }).expect(200);
      expect(r.body).toMatchObject({ status: 'deleted' });
      expect(r.headers['cache-control']).toContain('no-store');

      const row = mem.store.users.find((x) => x.id === u.id)!;
      expect(row).toMatchObject({
        firebaseUid: `deleted:${u.id}`,
        displayName: 'Deleted user',
        emailHash: null,
        phoneHash: null,
        phoneEnc: null,
      });
      expect(mem.store.addresses.filter((a) => a.userId === u.id)).toHaveLength(0);
      expect(mem.store.roles.filter((x) => x.userId === u.id)).toHaveLength(0);
      expect(revoker.revoked).toEqual([u.uid]);
      const entry = mem.store.audit.find((a) => a.action === 'account.delete');
      expect(entry).toMatchObject({ actorUserId: u.id, targetId: u.id, after: { identityRevoked: true, documentsRemoved: 1 } });
      expect(JSON.stringify(entry)).not.toContain('Asha');

      // The still-valid token no longer maps to the user row.
      expect((await call('get', '/me', u.token)).status).toBeGreaterThanOrEqual(401);
      expect((await call('delete', '/me', u.token, { confirm: 'DELETE' })).status).toBeGreaterThanOrEqual(401);
    });

    it('still succeeds when the identity could not be revoked, and records that in the audit row', async () => {
      const u = person();
      revoker.fail = true;
      try {
        await call('delete', '/me', u.token, { confirm: 'DELETE' }).expect(200);
      } finally {
        revoker.fail = false;
      }
      const entry = mem.store.audit.filter((a) => a.action === 'account.delete').at(-1);
      expect(entry).toMatchObject({ targetId: u.id, after: { identityRevoked: false } });
    });
  });
});

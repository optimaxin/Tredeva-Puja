import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { ENTITLEMENT_SERVICE } from '../src/modules/library/entitlement.js';
import { LIBRARY_REPOSITORY } from '../src/modules/library/repositories/library.repository.js';
import {
  LIBRARY_STORAGE,
  InMemoryLibraryStorage,
} from '../src/modules/library/storage/library-storage.js';
import { InMemoryLibraryRepository } from '../src/modules/library/testing/in-memory.js';
import { JPEG, RecordingQueue, StubEntitlement } from '../src/modules/library/testing/kit.js';
import { TRANSCODE_QUEUE } from '../src/modules/library/transcode-queue.js';
import { STREAM_ADMIN } from '../src/modules/library/stream/cloudflare-stream.js';
import { FakeStreamAdmin } from '../src/modules/library/testing/kit.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Slice 8b over HTTP with production wiring (configureApp incl. the raw poster parser, global guards, filters, throttler),
// a fake Firebase verifier and in-memory repository / storage / queue / entitlement. No database, no R2, no Redis.

const API = '/api/v1';
const SECRET = 'e2e-signing-secret-0123456789abcdef0123456789abcdef';
const UID = 'a'.repeat(32);
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

async function boot(streamEnabled: boolean) {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    R2_ACCOUNT_ID: 'a'.repeat(32),
    R2_ACCESS_KEY_ID: 'k',
    R2_SECRET_ACCESS_KEY: 's',
    LIBRARY_BUCKET: 'tredeva-library',
    LIBRARY_CDN_BASE_URL: 'https://cdn.test',
    LIBRARY_SIGNING_SECRET: SECRET,
    ...(streamEnabled
      ? {
          LIBRARY_STREAM_ENABLED: 'true',
          CF_STREAM_CUSTOMER_CODE: 'abcdefgh12345678',
          CF_STREAM_KEY_ID: 'key-id-1234',
          CF_STREAM_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
          CF_STREAM_ACCOUNT_ID: 'c'.repeat(32),
          CF_STREAM_API_TOKEN: 'tok',
        }
      : {}),
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const repo = new InMemoryLibraryRepository();
  const entitlement = new StubEntitlement();
  const streamAdmin = new FakeStreamAdmin();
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
    .overrideProvider(LIBRARY_REPOSITORY)
    .useValue(repo)
    .overrideProvider(LIBRARY_STORAGE)
    .useValue(new InMemoryLibraryStorage())
    .overrideProvider(TRANSCODE_QUEUE)
    .useValue(new RecordingQueue())
    .overrideProvider(ENTITLEMENT_SERVICE)
    .useValue(entitlement)
    .overrideProvider(STREAM_ADMIN)
    .useValue(streamAdmin)
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, repo, entitlement, streamAdmin };
}

let ip = 0;
const freshIp = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;

describe.each([true, false])('Library Cloudflare Stream (e2e), stream enabled = %s', (enabled) => {
  let h: Awaited<ReturnType<typeof boot>>;
  let app: INestApplication;
  let seq = 0;
  beforeAll(async () => {
    h = await boot(enabled);
    app = h.app;
  });
  afterAll(() => app.close());

  const call = (method: 'get' | 'post' | 'put', path: string, token: string | null, body?: object) => {
    const req = request(h.server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    const r = token ? req.set({ Authorization: `Bearer ${token}` }) : req;
    return body ? r.send(body) : r;
  };
  function user(roles: Array<'customer' | 'admin'> = ['customer']) {
    const uid = `st-u-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }
  const premiumVideo = (slug: string, streamUid: string | null = null) =>
    h.repo.seedVideo({
      slug,
      titleEn: slug,
      titleHi: slug,
      descriptionEn: 'd',
      descriptionHi: 'd',
      status: 'published',
      publishedAt: new Date(),
      durationSeconds: 600,
      posterKey: 'library/x/poster-abcd1234.jpg',
      access: 'premium',
      streamUid,
    });

  it('playback: an entitled viewer gets a Stream token only when enabled and linked; otherwise the R2 path', async () => {
    premiumVideo('s-linked', UID);
    premiumVideo('s-plain');
    const u = user();
    h.entitlement.premium.add(u.id);
    const linked = await call('post', '/library/videos/s-linked/playback', u.token, {}).expect(200);
    expect(linked.body.provider).toBe(enabled ? 'cloudflare-stream' : 'r2');
    expect(linked.body.stream === null).toBe(!enabled);
    if (enabled) expect(linked.body.hlsUrl).toContain('customer-abcdefgh12345678.cloudflarestream.com');
    expect(linked.headers['cache-control']).toContain('no-store');
    const plain = await call('post', '/library/videos/s-plain/playback', u.token, {}).expect(200);
    expect(plain.body.provider).toBe('r2');
    expect(plain.body.stream).toBeNull();
  });

  it('playback: the entitlement still gates a linked video (401 anonymous, 402 without premium)', async () => {
    premiumVideo('s-gated', UID.replace(/a/g, 'b'));
    await call('post', '/library/videos/s-gated/playback', null, {}).expect(401);
    await call('post', '/library/videos/s-gated/playback', user().token, {}).expect(402);
  });

  it('stream-token: 200 with a fresh token when enabled+linked, 404 STREAM_NOT_AVAILABLE otherwise, 402 / 401 first', async () => {
    premiumVideo('s-tok', UID.replace(/a/g, 'c'));
    premiumVideo('s-tok-plain');
    const u = user();
    await call('post', '/library/videos/s-tok/stream-token', null).expect(401);
    await call('post', '/library/videos/s-tok/stream-token', u.token).expect(402);
    h.entitlement.premium.add(u.id);
    const res = await call('post', '/library/videos/s-tok/stream-token', u.token);
    if (enabled) {
      expect(res.status).toBe(200);
      expect(res.body.provider).toBe('cloudflare-stream');
      expect(res.body.token.split('.')).toHaveLength(3);
      expect(Date.parse(res.body.expiresAt)).toBeGreaterThan(Date.now());
    } else {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('STREAM_NOT_AVAILABLE');
    }
    const plain = await call('post', '/library/videos/s-tok-plain/stream-token', u.token).expect(404);
    expect(plain.body.error.code).toBe('STREAM_NOT_AVAILABLE');
  });

  it('admin link: needs library.manage, locks first, never returns the uid, 409 on reuse, unlinks with null', async () => {
    const v = premiumVideo('s-admin');
    const other = premiumVideo('s-admin-2');
    const admin = user(['customer', 'admin']);
    await call('put', `/admin/library/videos/${v.id}/stream`, user().token, { streamUid: UID }).expect(403);
    await call('put', `/admin/library/videos/${v.id}/stream`, admin.token, { streamUid: 'nope' }).expect(400);
    const uid = 'd'.repeat(32);
    // The real admin client reports unconfigured when stream is off; the fake follows the same rule here.
    h.streamAdmin.configured = enabled;
    const res = await call('put', `/admin/library/videos/${v.id}/stream`, admin.token, { streamUid: uid });
    if (!enabled) {
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('STREAM_NOT_CONFIGURED');
      return;
    }
    expect(res.status).toBe(200);
    expect(res.body.streamLinked).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(uid);
    expect(h.streamAdmin.locked).toContain(uid);
    const dup = await call('put', `/admin/library/videos/${other.id}/stream`, admin.token, { streamUid: uid });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('STREAM_UID_TAKEN');
    const off = await call('put', `/admin/library/videos/${v.id}/stream`, admin.token, { streamUid: null }).expect(200);
    expect(off.body.streamLinked).toBe(false);
  });
});

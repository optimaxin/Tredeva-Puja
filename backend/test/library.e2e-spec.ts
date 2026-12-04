import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
import { verifyPlaybackToken } from '../src/modules/library/playback-token.js';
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
const PUBLIC_CACHE = 'public, s-maxage=300, stale-while-revalidate=3600';
const SECRET = 'e2e-signing-secret-0123456789abcdef0123456789abcdef';
const NIL = '00000000-0000-4000-8000-000000000000';

async function boot() {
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
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const repo = new InMemoryLibraryRepository();
  const storage = new InMemoryLibraryStorage();
  const queue = new RecordingQueue();
  const entitlement = new StubEntitlement();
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
    .useValue(storage)
    .overrideProvider(TRANSCODE_QUEUE)
    .useValue(queue)
    .overrideProvider(ENTITLEMENT_SERVICE)
    .useValue(entitlement)
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return {
    app,
    server: app.getHttpServer(),
    verifier,
    identity,
    repo,
    storage,
    queue,
    entitlement,
  };
}

let ip = 0;
const freshIp = () => `10.8.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('Library (e2e)', () => {
  let h: Awaited<ReturnType<typeof boot>>;
  let app: INestApplication;
  let seq = 0;

  beforeAll(async () => {
    h = await boot();
    app = h.app;
  });
  afterAll(() => app.close());

  const pub = (path: string) =>
    request(h.server).get(`${API}${path}`).set('X-Forwarded-For', freshIp());
  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token: string | null,
    body?: object,
  ) => {
    const req = request(h.server)[method](`${API}${path}`).set('X-Forwarded-For', freshIp());
    const r = token ? req.set(bearer(token)) : req;
    return body ? r.send(body) : r;
  };

  function user(roles: Array<'customer' | 'admin'> = ['customer']) {
    const uid = `lib-u-${++seq}`;
    const u = h.identity.users.seedUser(uid, roles);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }
  const admin = () => user(['customer', 'admin']);
  async function staff(permissions: string[]) {
    const adm = admin();
    const uid = `lib-staff-${++seq}`;
    const email = `${uid}@example.com`;
    h.verifier.issue(`tok-${uid}`, {
      uid,
      phoneVerified: true,
      phoneNumber: '+919876543210',
      email,
    });
    await call('post', '/auth/session', `tok-${uid}`).expect(200);
    await call('post', '/admin/staff', adm.token, { email, permissions }).expect(201);
    return { token: `tok-${uid}` };
  }

  function published(
    slug: string,
    over: Parameters<InMemoryLibraryRepository['seedVideo']>[0] extends infer T
      ? Partial<T>
      : never = {},
  ) {
    return h.repo.seedVideo({
      slug,
      titleEn: slug,
      titleHi: slug,
      descriptionEn: 'd',
      descriptionHi: 'd',
      status: 'published',
      publishedAt: new Date(),
      durationSeconds: 600,
      posterKey: 'library/x/poster-abcd1234.jpg',
      ...over,
    });
  }

  describe('public reads', () => {
    it('lists with a CDN cache header, no auth, validated query, and no playable URL', async () => {
      published('pub-a', { access: 'premium' });
      h.repo.seedVideo({ slug: 'pub-draft', status: 'draft' });
      const res = await pub('/library/videos').expect(200);
      expect(res.headers['cache-control']).toBe(PUBLIC_CACHE);
      const slugs = res.body.items.map((i: { slug: string }) => i.slug);
      expect(slugs).toContain('pub-a');
      expect(slugs).not.toContain('pub-draft');
      expect(JSON.stringify(res.body)).not.toMatch(/m3u8|library-src|\/p\//);
      expect((await pub('/library/videos?limit=100')).status).toBe(400);
      expect((await pub('/library/videos?access=gold')).status).toBe(400);
      expect((await pub('/library/videos?bogus=1')).status).toBe(400);
      const bad = await pub('/library/videos?cursor=%25%25%25');
      expect(bad.body.error.code).toBe('INVALID_CURSOR');
      expect(bad.headers['cache-control'] ?? '').not.toContain('public');
    });

    it('detail and related are cacheable, 404 is not, and a bad slug is 400', async () => {
      const v = published('pub-detail');
      h.repo.seedMarkers(v.id, [
        {
          kind: 'step',
          startMs: 0,
          endMs: null,
          textHi: null,
          textEn: null,
          transliteration: null,
          titleHi: 'क',
          titleEn: 'k',
        },
      ]);
      const d = await pub('/library/videos/pub-detail').expect(200);
      expect(d.headers['cache-control']).toBe(PUBLIC_CACHE);
      expect(d.body.markers.steps).toHaveLength(1);
      expect((await pub('/library/videos/pub-detail/related').expect(200)).body).toHaveProperty(
        'upsell',
      );
      const missing = await pub('/library/videos/nope');
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('VIDEO_NOT_FOUND');
      expect(missing.headers['cache-control'] ?? '').not.toContain('public');
      expect((await pub('/library/videos/Bad_Slug')).status).toBe(400);
    });
  });

  describe('playback', () => {
    it('is public for a free video (anonymous ok), no-store', async () => {
      const v = published('play-free', { access: 'free' });
      const res = await call('post', '/library/videos/play-free/playback', null).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        hlsUrl: `https://cdn.test/v/${v.id}/master.m3u8`,
        expiresAt: null,
        access: 'free',
        startPositionMs: 0,
        provider: 'r2',
        stream: null,
      });
    });

    it('premium: 401 anonymous, 401 for a bad token, 402 without entitlement, a verifying signed URL with it', async () => {
      const v = published('play-prem', { access: 'premium' });
      const u = user();
      expect((await call('post', '/library/videos/play-prem/playback', null)).status).toBe(401);
      expect((await call('post', '/library/videos/play-prem/playback', 'garbage')).status).toBe(
        401,
      );
      const no = await call('post', '/library/videos/play-prem/playback', u.token);
      expect(no.status).toBe(402);
      expect(no.body.error.code).toBe('PREMIUM_REQUIRED');
      expect(no.body.error.details.plans).toHaveLength(2);
      h.entitlement.premium.add(u.id);
      const ok = await call('post', '/library/videos/play-prem/playback', u.token).expect(200);
      expect(ok.headers['cache-control']).toBe('no-store');
      const m = new RegExp(
        `^https://cdn\\.test/p/${v.id}/(\\d+\\.[A-Za-z0-9_-]{43})/master\\.m3u8$`,
      ).exec(ok.body.hlsUrl);
      expect(m).not.toBeNull();
      expect(
        verifyPlaybackToken({
          secrets: [SECRET],
          videoId: v.id,
          token: m![1]!,
          nowSec: Math.floor(Date.now() / 1000),
        }),
      ).toBe('ok');
    });

    it('rejects an unknown body field (strict) and 404s an unpublished slug', async () => {
      published('play-strict', { access: 'free' });
      const bad = await call('post', '/library/videos/play-strict/playback', null, { hack: true });
      expect(bad.status).toBe(400);
      h.repo.seedVideo({ slug: 'play-ready', status: 'ready' });
      expect((await call('post', '/library/videos/play-ready/playback', null)).status).toBe(404);
    });
  });

  describe('progress, bookmarks, continue (owner only, no-store)', () => {
    it('requires auth, stores progress, resumes, and validates the body strictly', async () => {
      published('prog', { access: 'free', durationSeconds: 1000 });
      expect(
        (await call('put', '/library/videos/prog/progress', null, { positionMs: 1, durationMs: 2 }))
          .status,
      ).toBe(401);
      const a = user();
      const put = await call('put', '/library/videos/prog/progress', a.token, {
        positionMs: 100_000,
        durationMs: 1_000_000,
      }).expect(200);
      expect(put.headers['cache-control']).toBe('no-store');
      expect(put.body).toMatchObject({ positionMs: 100_000, completed: false });
      expect(
        (await call('get', '/library/videos/prog/progress', a.token).expect(200)).body.positionMs,
      ).toBe(100_000);
      expect(
        (await call('get', '/library/videos/prog/progress', user().token).expect(200)).body
          .positionMs,
      ).toBe(0);
      expect(
        (
          await call('put', '/library/videos/prog/progress', a.token, {
            positionMs: -1,
            durationMs: 2,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('put', '/library/videos/prog/progress', a.token, {
            positionMs: 1,
            durationMs: 2,
            x: 1,
          })
        ).status,
      ).toBe(400);
      const resume = await call('post', '/library/videos/prog/playback', a.token).expect(200);
      expect(resume.body.startPositionMs).toBe(100_000);
      const cont = await call('get', '/library/me/continue', a.token).expect(200);
      expect(cont.body.items.map((i: { slug: string }) => i.slug)).toEqual(['prog']);
      expect(
        (await call('get', '/library/me/continue', user().token).expect(200)).body.items,
      ).toEqual([]);
      expect((await call('get', '/library/me/continue', null)).status).toBe(401);
    });

    it('bookmarks: create, list, delete; another user gets 404; premium needs the entitlement', async () => {
      published('bm', { access: 'free' });
      published('bm-prem', { access: 'premium' });
      const a = user();
      const b = user();
      const created = await call('post', '/library/videos/bm/bookmarks', a.token, {
        positionMs: 5000,
        label: ' Aarti ',
      }).expect(201);
      expect(created.body).toMatchObject({ positionMs: 5000, label: 'Aarti' });
      expect(
        (await call('get', '/library/videos/bm/bookmarks', a.token).expect(200)).body.items,
      ).toHaveLength(1);
      expect(
        (await call('get', '/library/videos/bm/bookmarks', b.token).expect(200)).body.items,
      ).toEqual([]);
      expect(
        (await call('delete', `/library/videos/bm/bookmarks/${created.body.id}`, b.token)).status,
      ).toBe(404);
      expect(
        (await call('get', '/library/me/bookmarks', a.token).expect(200)).body.items[0].video.slug,
      ).toBe('bm');
      expect(
        (await call('delete', `/library/videos/bm/bookmarks/${created.body.id}`, a.token)).status,
      ).toBe(204);
      expect((await call('delete', `/library/videos/bm/bookmarks/${NIL}`, a.token)).status).toBe(
        404,
      );
      expect(
        (await call('delete', '/library/videos/bm/bookmarks/not-a-uuid', a.token)).status,
      ).toBe(400);
      const prem = await call('post', '/library/videos/bm-prem/bookmarks', a.token, {
        positionMs: 1,
      });
      expect(prem.status).toBe(402);
      h.entitlement.premium.add(a.id);
      await call('post', '/library/videos/bm-prem/bookmarks', a.token, { positionMs: 1 }).expect(
        201,
      );
    });
  });

  describe('admin', () => {
    const body = (over: object = {}) => ({
      slug: `adm-${++seq}`,
      titleEn: 'Ganesh Puja',
      titleHi: 'गणेश पूजा',
      ...over,
    });

    it('is 401 without a token, 403 to a customer and to staff without library.manage, ok with it', async () => {
      expect((await call('get', '/admin/library/videos', null)).status).toBe(401);
      expect((await call('get', '/admin/library/videos', user().token)).status).toBe(403);
      const without = await staff(['catalog.manage']);
      expect((await call('get', '/admin/library/videos', without.token)).status).toBe(403);
      expect((await call('post', '/admin/library/videos', without.token, body())).status).toBe(403);
      const withPerm = await staff(['library.manage']);
      const list = await call('get', '/admin/library/videos', withPerm.token).expect(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect((await call('post', '/admin/library/videos', withPerm.token, body())).status).toBe(
        201,
      );
    });

    it('create -> upload-url -> confirm -> (transcoder) -> markers -> poster -> publish, audited, with the queue message', async () => {
      const adm = admin();
      const created = await call(
        'post',
        '/admin/library/videos',
        adm.token,
        body({ descriptionEn: 'En', descriptionHi: 'हिं', access: 'free' }),
      ).expect(201);
      const id = created.body.id as string;
      expect(created.body).toMatchObject({ status: 'draft', access: 'free' });

      const up = await call('post', `/admin/library/videos/${id}/upload-url`, adm.token, {
        contentType: 'video/mp4',
        sizeBytes: 1_000_000,
      }).expect(200);
      expect(up.body).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'video/mp4' } });
      expect(h.storage.presigned.at(-1)!.key).toBe(`library-src/${id}/source.mp4`);
      expect(
        (await call('post', `/admin/library/videos/${id}/confirm-upload`, adm.token)).status,
      ).toBe(409); // nothing uploaded yet

      h.storage.upload(`library-src/${id}/source.mp4`, 1_000_000, 'video/mp4');
      const conf = await call(
        'post',
        `/admin/library/videos/${id}/confirm-upload`,
        adm.token,
      ).expect(200);
      expect(conf.body).toMatchObject({ status: 'processing', transcode: { state: 'queued' } });
      expect(h.queue.added.at(-1)).toMatchObject({
        name: 'library.transcode',
        data: { videoId: id },
      });

      // the transcoder (another process) finishes
      const job = [...h.repo.jobs.values()].find((j) => j.videoId === id)!;
      await h.repo.claimTranscode({ jobId: job.id, videoId: id, now: new Date() });
      await h.repo.completeTranscode({
        jobId: job.id,
        videoId: id,
        durationSeconds: 300,
        renditions: [],
        now: new Date(),
      });

      const early = await call('post', `/admin/library/videos/${id}/publish`, adm.token);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('PUBLISH_REQUIREMENTS_UNMET');
      expect(early.body.error.details.missing.sort()).toEqual(['poster', 'steps']);

      const bad = await call('put', `/admin/library/videos/${id}/markers`, adm.token, {
        markers: [
          { kind: 'mantra', startMs: 0, endMs: 5000, textHi: 'ॐ' },
          { kind: 'mantra', startMs: 1000, endMs: 6000, textHi: 'ॐ' },
        ],
      });
      expect(bad.status).toBe(422);
      expect(bad.body.error.code).toBe('MARKERS_INVALID');
      expect(
        (
          await call('put', `/admin/library/videos/${id}/markers`, adm.token, {
            markers: [{ kind: 'step', startMs: 0, titleHi: 'क' }],
          })
        ).status,
      ).toBe(400);
      await call('put', `/admin/library/videos/${id}/markers`, adm.token, {
        markers: [
          { kind: 'step', startMs: 0, titleHi: 'संकल्प', titleEn: 'Sankalp' },
          { kind: 'mantra', startMs: 1000, endMs: 5000, textHi: 'ॐ', transliteration: 'om' },
        ],
      }).expect(200);

      const poster = await request(h.server)
        .post(`${API}/admin/library/videos/${id}/poster`)
        .set('X-Forwarded-For', freshIp())
        .set(bearer(adm.token))
        .set('Content-Type', 'image/jpeg')
        .send(JPEG)
        .expect(200);
      expect(poster.body.posterUrl).toMatch(
        new RegExp(`^https://cdn.test/v/${id}/poster-[0-9a-f]{8}\\.jpg$`),
      );
      expect(
        (
          await request(h.server)
            .post(`${API}/admin/library/videos/${id}/poster`)
            .set('X-Forwarded-For', freshIp())
            .set(bearer(adm.token))
            .set('Content-Type', 'image/png')
            .send(JPEG)
        ).status,
      ).toBe(400);
      expect(
        (
          await request(h.server)
            .post(`${API}/admin/library/videos/${id}/poster`)
            .set('X-Forwarded-For', freshIp())
            .set('Content-Type', 'image/jpeg')
            .send(JPEG)
        ).status,
      ).toBe(401);

      const pre = await call('post', `/admin/library/videos/${id}/preview`, adm.token).expect(200);
      expect(pre.body.hlsUrl).toContain(`/p/${id}/`);

      const pubd = await call('post', `/admin/library/videos/${id}/publish`, adm.token).expect(200);
      expect(pubd.body.status).toBe('published');
      expect(h.storage.objects.has(`library/${id}/.public`)).toBe(true); // free -> public marker for the edge
      // now it is on the public site
      const slug = created.body.slug as string;
      expect((await pub(`/library/videos/${slug}`).expect(200)).body.markers.mantras).toHaveLength(
        1,
      );
      const unpub = await call('post', `/admin/library/videos/${id}/unpublish`, adm.token).expect(
        200,
      );
      expect(unpub.body.status).toBe('ready');
      expect((await pub(`/library/videos/${slug}`)).status).toBe(404);

      const actions = h.repo.audits.filter((a) => a.targetId === id).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'library.video.create',
          'library.video.upload-url',
          'library.video.confirm-upload',
          'library.video.markers',
          'library.video.poster',
          'library.video.publish',
          'library.video.unpublish',
        ]),
      );
    });

    it('creates without a slug (server-generated from titleEn) and takes a poster before any source exists', async () => {
      const adm = admin();
      const a = await call('post', '/admin/library/videos', adm.token, {
        titleEn: 'Navratri Aarti',
        titleHi: 'आरती',
      }).expect(201);
      expect(a.body.slug).toBe('navratri-aarti');
      const b = await call('post', '/admin/library/videos', adm.token, {
        titleEn: 'Navratri Aarti',
        titleHi: 'आरती',
      }).expect(201);
      expect(b.body.slug).toBe('navratri-aarti-2');
      const poster = await request(h.server)
        .post(`${API}/admin/library/videos/${a.body.id}/poster`)
        .set('X-Forwarded-For', freshIp())
        .set(bearer(adm.token))
        .set('Content-Type', 'image/jpeg')
        .send(JPEG)
        .expect(200);
      expect(poster.body.posterKey).toContain(`library/${a.body.id}/poster-`);
      expect(
        (await call('get', `/admin/library/videos/${a.body.id}`, adm.token).expect(200)).body,
      ).toMatchObject({
        status: 'draft',
        transcode: null,
        renditions: [],
        markers: { steps: [], mantras: [] },
      });
    });

    it('validates strictly: unknown fields, bad slug, bad ids, empty patch, oversize and wrong type uploads', async () => {
      const adm = admin();
      expect(
        (await call('post', '/admin/library/videos', adm.token, { ...body(), extra: 1 })).status,
      ).toBe(400);
      expect(
        (await call('post', '/admin/library/videos', adm.token, body({ slug: 'Bad Slug' }))).status,
      ).toBe(400);
      expect(
        (await call('post', '/admin/library/videos', adm.token, body({ access: 'gold' }))).status,
      ).toBe(400);
      expect((await call('get', '/admin/library/videos/not-a-uuid', adm.token)).status).toBe(400);
      expect((await call('get', `/admin/library/videos/${NIL}`, adm.token)).status).toBe(404);
      const v = await call('post', '/admin/library/videos', adm.token, body()).expect(201);
      expect(
        (await call('patch', `/admin/library/videos/${v.body.id}`, adm.token, {})).status,
      ).toBe(400);
      const dup = await call(
        'post',
        '/admin/library/videos',
        adm.token,
        body({ slug: v.body.slug }),
      );
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('SLUG_TAKEN');
      const tooBig = await call(
        'post',
        `/admin/library/videos/${v.body.id}/upload-url`,
        adm.token,
        { contentType: 'video/mp4', sizeBytes: 5000 * 1024 * 1024 },
      );
      expect(tooBig.status).toBe(413);
      expect(tooBig.body.error.code).toBe('UPLOAD_TOO_LARGE');
      const wrong = await call('post', `/admin/library/videos/${v.body.id}/upload-url`, adm.token, {
        contentType: 'application/zip',
        sizeBytes: 5,
      });
      expect(wrong.status).toBe(415);
      expect(wrong.body.error.code).toBe('UPLOAD_TYPE_UNSUPPORTED');
      expect((await call('delete', `/admin/library/videos/${v.body.id}`, adm.token)).status).toBe(
        204,
      );
    });
  });
});

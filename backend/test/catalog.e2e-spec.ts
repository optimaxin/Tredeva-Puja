import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { CATALOG_REPOSITORY } from '../src/modules/catalog/repositories/catalog.repository.js';
import {
  IMAGE_STORAGE,
  InMemoryImageStorage,
} from '../src/modules/catalog/storage/image-storage.js';
import { InMemoryCatalogRepository } from '../src/modules/catalog/testing/in-memory.js';
import { JPEG, PNG, seedCatalog } from '../src/modules/catalog/testing/kit.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Production wiring (configureApp incl. the raw image parser, global guards, filters, throttler) with a fake
// Firebase verifier and in-memory repositories. Covers the public catalog and the admin catalog journeys.

const API = '/api/v1';
const PUBLIC_CACHE = 'public, s-maxage=300, stale-while-revalidate=3600';

interface Harness {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  verifier: FakeTokenVerifier;
  identity: ReturnType<typeof createInMemoryIdentity>;
  repo: InMemoryCatalogRepository;
  storage: InMemoryImageStorage;
}

async function boot(): Promise<Harness> {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const repo = new InMemoryCatalogRepository();
  const storage = new InMemoryImageStorage();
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
    .useValue(repo)
    .overrideProvider(IMAGE_STORAGE)
    .useValue(storage)
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, repo, storage };
}

let ip = 0;
const freshIp = () => `10.4.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const NIL = '00000000-0000-4000-8000-000000000000';

describe('Catalog (e2e)', () => {
  let h: Harness;
  let seq = 0;

  beforeAll(async () => {
    h = await boot();
  });
  afterAll(() => h.app.close());

  const pub = (path: string, from = freshIp()) =>
    request(h.server).get(`${API}${path}`).set('X-Forwarded-For', from);

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token: string,
    body?: object,
  ) => {
    const req = request(h.server)
      [method](`${API}${path}`)
      .set(bearer(token))
      .set('X-Forwarded-For', freshIp());
    return body ? req.send(body) : req;
  };

  const upload = (path: string, token: string | null, type: string, body: Buffer) => {
    const req = request(h.server)
      .put(`${API}${path}`)
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', type);
    return (token ? req.set(bearer(token)) : req).send(body);
  };

  function admin() {
    const uid = `cat-admin-${++seq}`;
    const u = h.identity.users.seedUser(uid, ['customer', 'admin']);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  function customer() {
    const uid = `cat-cust-${++seq}`;
    h.identity.users.seedUser(uid, ['customer']);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}` };
  }

  /** A real staff member made through POST /admin/staff, with exactly these permissions. */
  async function staff(permissions: string[]) {
    const adm = admin();
    const uid = `cat-staff-${++seq}`;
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

  describe('public reads (no login)', () => {
    let data: ReturnType<typeof seedCatalog>;
    beforeAll(() => {
      data = seedCatalog(h.repo);
    });

    it('lists published pujas with a CDN cache header and no auth', async () => {
      const res = await pub('/pujas').expect(200);
      expect(res.headers['cache-control']).toBe(PUBLIC_CACHE);
      expect(res.body.items.map((p: { slug: string }) => p.slug)).toEqual([
        'satyanarayan-katha',
        'griha-pravesh',
        'rudrabhishek',
        'ganesh-puja',
      ]);
      expect(res.body.nextCursor).toBeNull();
      expect(JSON.stringify(res.body)).not.toContain('secret-draft');
      expect(res.body.items[1]).toMatchObject({
        fromPricePaise: 300_000,
        category: { slug: 'griha' },
        modes: [
          { mode: 'offline', durationMinutes: 180, basePricePaise: 500_000 },
          { mode: 'online', durationMinutes: 120, basePricePaise: 300_000 },
        ],
      });
    });

    it('filters, paginates and validates the query', async () => {
      expect((await pub('/pujas?deity=shiva').expect(200)).body.items).toHaveLength(1);
      const first = await pub('/pujas?limit=3').expect(200);
      expect(first.body.items).toHaveLength(3);
      const second = await pub(`/pujas?limit=3&cursor=${first.body.nextCursor}`).expect(200);
      expect(second.body.items.map((p: { slug: string }) => p.slug)).toEqual(['ganesh-puja']);
      expect((await pub('/pujas?limit=500')).status).toBe(400);
      expect((await pub('/pujas?mode=temple')).status).toBe(400);
      const bad = await pub('/pujas?cursor=%25%25%25');
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('INVALID_CURSOR');
      expect(bad.headers['cache-control'] ?? '').not.toContain('public');
    });

    it('searches Hindi, English, transliterations and typos', async () => {
      const q = (text: string) => pub(`/pujas/search?q=${encodeURIComponent(text)}`).expect(200);
      const hindi = await q('सत्यनारायण');
      expect(hindi.headers['cache-control']).toBe(PUBLIC_CACHE);
      expect(hindi.body.items[0].slug).toBe('satyanarayan-katha');
      expect((await q('satya narayan')).body.items[0].slug).toBe('satyanarayan-katha');
      expect((await q('satynarayan')).body.items[0].slug).toBe('satyanarayan-katha');
      const alias = await q('housewarming');
      expect(alias.body.items[0]).toMatchObject({
        slug: 'griha-pravesh',
        matchedAlias: 'housewarming',
      });
      expect((await q('x')).body.items).toEqual([]);
      expect((await q('hidden alias')).body.items).toEqual([]);
      expect((await pub('/pujas/search')).status).toBe(400);
      expect((await pub('/pujas/search?q=')).status).toBe(400);
    });

    it('does not let /pujas/:slug shadow /pujas/search and /pujas/slugs', async () => {
      const slugs = await pub('/pujas/slugs').expect(200);
      expect(slugs.body.items.map((s: { slug: string }) => s.slug)).toContain('rudrabhishek');
      expect((await pub('/pujas/search?q=rudra').expect(200)).body).toHaveProperty('items');
    });

    it('serves a detail page, 404s drafts, and redirects a retired slug with 200', async () => {
      const d = await pub('/pujas/satyanarayan-katha').expect(200);
      expect(d.headers['cache-control']).toBe(PUBLIC_CACHE);
      expect(d.body).toMatchObject({ slug: 'satyanarayan-katha', nameHi: 'सत्यनारायण कथा' });
      expect(d.body.related.map((r: { slug: string }) => r.slug)).toEqual([
        'rudrabhishek',
        'ganesh-puja',
      ]);

      const missing = await pub('/pujas/secret-draft');
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('PUJA_NOT_FOUND');
      expect(missing.headers['cache-control'] ?? '').not.toContain('public');
      expect((await pub('/pujas/Not_A_Slug')).status).toBe(400);

      h.repo.slugHistory.set('old-satya', data.satya.id);
      const redirect = await pub('/pujas/old-satya').expect(200);
      expect(redirect.body).toEqual({ redirectTo: 'satyanarayan-katha' });
    });

    it('serves categories, deities and festivals', async () => {
      const cats = await pub('/catalog/categories').expect(200);
      expect(cats.headers['cache-control']).toBe(PUBLIC_CACHE);
      expect(cats.body.items.map((c: { slug: string }) => c.slug)).toEqual(['griha', 'katha-vrat']);
      expect((await pub('/catalog/deities').expect(200)).body.items).toHaveLength(2);
      h.repo.festivals.set('diwali', {
        id: NIL,
        slug: 'diwali',
        nameEn: 'Diwali',
        nameHi: 'दीपावली',
        descriptionEn: null,
        descriptionHi: null,
        startsOn: '2026-11-08',
        endsOn: '2026-11-12',
        imageKey: null,
        published: true,
        pujaIds: [data.ganesh.id, data.draft.id],
      });
      const list = await pub('/catalog/festivals').expect(200);
      expect(list.body.items[0].slug).toBe('diwali');
      const f = await pub('/catalog/festivals/diwali').expect(200);
      expect(f.body.pujas.map((p: { slug: string }) => p.slug)).toEqual(['ganesh-puja']);
      expect((await pub('/catalog/festivals/holi')).status).toBe(404);
    });

    it('throttles search per client IP (60 per minute) without affecting others', async () => {
      const noisy = '10.9.9.9';
      let last = 0;
      for (let i = 0; i < 61; i++) last = (await pub('/pujas/search?q=satya', noisy)).status;
      expect(last).toBe(429);
      expect((await pub('/pujas/search?q=satya', '10.9.9.10')).status).toBe(200);
    });
  });

  describe('admin access', () => {
    it('answers 401 without a token and 403 to a customer', async () => {
      expect((await request(h.server).get(`${API}/admin/catalog/pujas`)).status).toBe(401);
      expect((await call('get', '/admin/catalog/pujas', customer().token)).status).toBe(403);
      expect((await call('get', '/admin/catalog/categories', customer().token)).status).toBe(403);
    });

    it('refuses staff without catalog.manage and names the missing feature; allows with it', async () => {
      const without = await staff(['pandits.view']);
      const res = await call('get', '/admin/catalog/pujas', without.token);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({
        code: 'FORBIDDEN',
        details: { required: ['catalog.manage'] },
      });
      for (const path of [
        '/admin/catalog/categories',
        '/admin/catalog/deities',
        '/admin/catalog/festivals',
      ]) {
        expect((await call('get', path, without.token)).status).toBe(403);
      }
      expect(
        (
          await call('post', '/admin/catalog/pujas', without.token, {
            slug: 'x',
            nameEn: 'X',
            nameHi: 'X',
          })
        ).status,
      ).toBe(403);
      expect(
        (await upload(`/admin/catalog/pujas/${NIL}/image`, without.token, 'image/jpeg', JPEG))
          .status,
      ).toBe(403);

      const withIt = await staff(['catalog.manage']);
      const ok = await call('get', '/admin/catalog/pujas', withIt.token).expect(200);
      expect(ok.headers['cache-control']).toBe('no-store');
    });
  });

  describe('admin journey', () => {
    it('builds a puja from scratch to live, renames it, uploads an image and takes it down', async () => {
      const adm = admin();
      const cat = await call('post', '/admin/catalog/categories', adm.token, {
        slug: 'yagya',
        nameEn: 'Yagya',
        nameHi: 'यज्ञ',
      }).expect(201);
      const deity = await call('post', '/admin/catalog/deities', adm.token, {
        slug: 'agni',
        nameEn: 'Agni',
        nameHi: 'अग्नि',
      }).expect(201);
      const created = await call('post', '/admin/catalog/pujas', adm.token, {
        slug: 'maha-havan',
        nameEn: 'Maha Havan',
        nameHi: 'महा हवन',
        categoryId: cat.body.id,
        deityId: deity.body.id,
        shortDescriptionEn: 'A havan.',
        shortDescriptionHi: 'एक हवन।',
      }).expect(201);
      const id = created.body.id as string;
      expect(created.body).toMatchObject({ status: 'draft', modes: [], aliases: [] });
      expect(created.headers['cache-control']).toBe('no-store');

      // Not yet public, not publishable (no priced mode).
      expect((await pub('/pujas/maha-havan')).status).toBe(404);
      const unmet = await call('post', `/admin/catalog/pujas/${id}/publish`, adm.token);
      expect(unmet.status).toBe(409);
      expect(unmet.body.error).toMatchObject({
        code: 'PUBLISH_REQUIREMENTS_UNMET',
        details: { missing: ['pricedMode'] },
      });

      await call('put', `/admin/catalog/pujas/${id}/modes`, adm.token, {
        modes: [{ mode: 'offline', durationMinutes: 120, basePricePaise: 350_000 }],
      }).expect(200);
      const aliased = await call('put', `/admin/catalog/pujas/${id}/aliases`, adm.token, {
        aliases: ['mahahavan', 'महाहवन', 'Maha Havan '],
      }).expect(200);
      expect(aliased.body.aliases).toEqual(['Maha Havan', 'mahahavan', 'महाहवन']); // by normalised form
      const live = await call('post', `/admin/catalog/pujas/${id}/publish`, adm.token).expect(200);
      expect(live.body.status).toBe('published');

      const detail = await pub('/pujas/maha-havan').expect(200);
      expect(detail.body).toMatchObject({ fromPricePaise: 350_000, category: { slug: 'yagya' } });
      expect((await pub('/pujas/search?q=mahahavan').expect(200)).body.items[0].slug).toBe(
        'maha-havan',
      );

      // Rename keeps the old URL working.
      await call('patch', `/admin/catalog/pujas/${id}`, adm.token, {
        slug: 'maha-havan-puja',
      }).expect(200);
      expect((await pub('/pujas/maha-havan').expect(200)).body).toEqual({
        redirectTo: 'maha-havan-puja',
      });
      expect(
        (
          await call('post', '/admin/catalog/pujas', adm.token, {
            slug: 'maha-havan',
            nameEn: 'X',
            nameHi: 'X',
          })
        ).body.error.code,
      ).toBe('SLUG_TAKEN');

      // Image: raw body, content addressed, shows up in the public API.
      const img = await upload(
        `/admin/catalog/pujas/${id}/image`,
        adm.token,
        'image/jpeg',
        JPEG,
      ).expect(200);
      expect(img.body.imageKey).toMatch(new RegExp(`^catalog/pujas/${id}/[0-9a-f]{8}\\.jpg$`));
      expect(h.storage.objects.has(img.body.imageKey)).toBe(true);
      expect((await pub('/pujas/maha-havan-puja')).body.imageUrl).toBe(
        `https://img.test/${img.body.imageKey}`,
      );

      // Category in use cannot be deleted.
      const inUse = await call('delete', `/admin/catalog/categories/${cat.body.id}`, adm.token);
      expect(inUse.status).toBe(409);
      expect(inUse.body.error.code).toBe('IN_USE');

      // Unpublish takes it down everywhere, including the old slug.
      await call('post', `/admin/catalog/pujas/${id}/unpublish`, adm.token).expect(200);
      expect((await pub('/pujas/maha-havan-puja')).status).toBe(404);
      expect((await pub('/pujas/maha-havan')).status).toBe(404);
      expect((await pub('/pujas/search?q=mahahavan')).body.items).toEqual([]);

      // Every write above is in the audit trail, with the actor.
      const actions = h.repo.audits.filter((a) => a.actorId === adm.id).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'catalog.category.create',
          'catalog.deity.create',
          'catalog.puja.create',
          'catalog.puja.modes',
          'catalog.puja.aliases',
          'catalog.puja.publish',
          'catalog.puja.update',
          'catalog.puja.image',
          'catalog.puja.unpublish',
        ]),
      );
    });

    it('validates bodies strictly and 404s unknown ids', async () => {
      const adm = admin();
      const bad = await call('post', '/admin/catalog/pujas', adm.token, {
        slug: 'Bad Slug',
        nameEn: 'X',
        nameHi: 'X',
        status: 'published',
      });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
      expect((await call('get', '/admin/catalog/pujas/not-a-uuid', adm.token)).status).toBe(400);
      expect((await call('get', `/admin/catalog/pujas/${NIL}`, adm.token)).body.error.code).toBe(
        'PUJA_NOT_FOUND',
      );
      expect(
        (await call('patch', `/admin/catalog/pujas/${NIL}`, adm.token, { position: 1 })).status,
      ).toBe(404);
      expect(
        (await call('put', `/admin/catalog/pujas/${NIL}/modes`, adm.token, { modes: [] })).status,
      ).toBe(404);
      expect((await call('delete', `/admin/catalog/categories/${NIL}`, adm.token)).status).toBe(
        404,
      );
      expect(
        (
          await call('put', `/admin/catalog/pujas/${NIL}/modes`, adm.token, {
            modes: [
              { mode: 'online', durationMinutes: 30, basePricePaise: 1 },
              { mode: 'online', durationMinutes: 30, basePricePaise: 2 },
            ],
          })
        ).status,
      ).toBe(400);
    });

    it('creates festivals and links pujas', async () => {
      const adm = admin();
      const { satya } = seedCatalog(h.repo);
      const f = await call('post', '/admin/catalog/festivals', adm.token, {
        slug: 'navratri',
        nameEn: 'Navratri',
        nameHi: 'नवरात्रि',
        startsOn: '2026-10-11',
        endsOn: '2026-10-20',
        published: true,
        pujaIds: [satya.id],
      }).expect(201);
      expect((await pub('/catalog/festivals/navratri').expect(200)).body.pujas).toHaveLength(1);
      await call('patch', `/admin/catalog/festivals/${f.body.id}`, adm.token, {
        endsOn: '2026-10-01',
      }).expect(400);
      await call('delete', `/admin/catalog/festivals/${f.body.id}`, adm.token).expect(204);
      expect((await pub('/catalog/festivals/navratri')).status).toBe(404);
    });
  });

  describe('image uploads', () => {
    let adm: { token: string };
    let id: string;
    beforeAll(async () => {
      adm = admin();
      const res = await call('post', '/admin/catalog/pujas', adm.token, {
        slug: 'img-test',
        nameEn: 'Img',
        nameHi: 'छवि',
      });
      id = res.body.id;
    });

    it('is not parsed without credentials (401) and rejects unsupported types (400)', async () => {
      expect(
        (await upload(`/admin/catalog/pujas/${id}/image`, null, 'image/jpeg', JPEG)).status,
      ).toBe(401);
      const gif = await upload(
        `/admin/catalog/pujas/${id}/image`,
        adm.token,
        'image/gif',
        Buffer.from('GIF89a'),
      );
      expect(gif.status).toBe(400);
      expect(gif.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      const lie = await upload(`/admin/catalog/pujas/${id}/image`, adm.token, 'image/png', JPEG);
      expect(lie.status).toBe(400);
      const text = await upload(
        `/admin/catalog/pujas/${id}/image`,
        adm.token,
        'text/plain',
        Buffer.from('hi'),
      );
      expect(text.status).toBe(400);
    });

    it('answers 413 FILE_TOO_LARGE above 2 MB, in the standard envelope', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 10, 7)]);
      const res = await upload(`/admin/catalog/pujas/${id}/image`, adm.token, 'image/png', big);
      expect(res.status).toBe(413);
      expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    });

    it('takes categories, deities and festivals too, and 404s a missing record', async () => {
      const cat = await call('post', '/admin/catalog/categories', adm.token, {
        slug: 'img-cat',
        nameEn: 'C',
        nameHi: 'स',
      });
      const ok = await upload(
        `/admin/catalog/categories/${cat.body.id}/image`,
        adm.token,
        'image/png',
        PNG,
      );
      expect(ok.status).toBe(200);
      expect(ok.body.imageKey).toMatch(/^catalog\/categories\//);
      expect(
        (await upload(`/admin/catalog/pujas/${NIL}/image`, adm.token, 'image/png', PNG)).status,
      ).toBe(404);
      expect(
        (await upload(`/admin/catalog/widgets/${NIL}/image`, adm.token, 'image/png', PNG)).status,
      ).toBe(400);
    });
  });
});

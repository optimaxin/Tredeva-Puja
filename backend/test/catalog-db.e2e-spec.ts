import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { PERMISSIONS } from '../src/db/schema/permissions.js';
import { DrizzleCatalogRepository } from '../src/modules/catalog/drizzle/drizzle-catalog.repository.js';
import { publishProblems } from '../src/modules/catalog/publish-rules.js';
import type {
  AuditBuilder,
  PujaInput,
} from '../src/modules/catalog/repositories/catalog.repository.js';
import type { TxAudit } from '../src/modules/catalog/repositories/records.js';
import { catalogCompact, catalogNorm } from '../src/modules/catalog/text.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS + pg_trgm (in the
 * `extensions` schema, as on Supabase). Builds a throwaway schema from 0001 + 0006 + 0009, exercises the
 * migration (constraints, triggers, RLS, SQL normalisation == TS normalisation) and the real Drizzle
 * catalog repository including the search ranking. Nothing is ever written to `public`; the schema is
 * dropped afterwards.
 */
const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (n: string) => readFileSync(resolve(dir, n), 'utf8');

describe.skipIf(!url)('catalog (real Postgres)', { timeout: 90_000 }, () => {
  const schemaName = `cat_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let repo: DrizzleCatalogRepository;
  let actor: string;

  const audit =
    <T>(action: string): AuditBuilder<T> =>
    (before, after): TxAudit => ({
      action,
      targetType: 'test',
      targetId: 'x',
      requestId: 'req-1',
      ip: '203.0.113.1',
      before: before === null ? null : { seen: true },
      after: after === null ? null : { seen: true },
    });

  const pujaInput = (over: Partial<PujaInput> & { slug: string }): PujaInput => ({
    categoryId: null,
    deityId: null,
    nameEn: over.slug,
    nameHi: over.slug,
    shortDescriptionEn: 'Short.',
    shortDescriptionHi: 'छोटा।',
    descriptionEn: null,
    descriptionHi: null,
    benefitsEn: [],
    benefitsHi: [],
    faqs: [],
    samagriKitId: null,
    attributes: {},
    position: 0,
    ...over,
  });

  /** Creates, prices and publishes a puja through the repository, like the admin service would. */
  async function live(
    over: Partial<PujaInput> & { slug: string },
    aliases: string[] = [],
    price: number | null = 100_000,
  ) {
    const category = await ensureCategory();
    const created = await repo.createPujaAudited(
      pujaInput({ categoryId: category, ...over }),
      actor,
      audit('puja.create'),
    );
    if (!created.ok) throw new Error(`create failed: ${created.reason}`);
    const id = created.value.id;
    await repo.replaceModesAudited(
      id,
      [{ mode: 'offline', durationMinutes: 60, basePricePaise: price }],
      actor,
      audit('puja.modes'),
    );
    if (aliases.length) await repo.replaceAliasesAudited(id, aliases, actor, audit('puja.aliases'));
    const res = await repo.setPujaStatusAudited(
      id,
      'published',
      ['draft', 'archived'],
      publishProblems,
      actor,
      audit('puja.publish'),
    );
    if (!res.ok) throw new Error(`publish failed: ${res.reason}`);
    return id;
  }

  let categoryId: string | undefined;
  async function ensureCategory(): Promise<string> {
    if (categoryId) return categoryId;
    const c = await repo.createTaxonomyAudited(
      'categories',
      {
        slug: 'katha',
        nameEn: 'Katha',
        nameHi: 'कथा',
        descriptionEn: null,
        descriptionHi: null,
        position: 0,
      },
      actor,
      audit('category.create'),
    );
    if (!c.ok) throw new Error('category');
    categoryId = c.value.id;
    return categoryId;
  }

  beforeAll(async () => {
    admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
    await admin.unsafe('create extension if not exists postgis');
    await admin.unsafe('create extension if not exists pgcrypto');
    await admin.unsafe('create extension if not exists pg_trgm');
    await admin.unsafe(`create schema ${schemaName}`);
    sql = postgres(url as string, {
      max: 5,
      prepare: false,
      onnotice: () => undefined,
      connection: { search_path: `${schemaName},extensions,public` },
    });
    await sql.unsafe(read('0001_identity.sql'));
    await sql.unsafe(read('0006_staff.sql'));
    await sql.unsafe(read('0009_catalog.sql'));
    const [u] = await sql<
      { id: string }[]
    >`insert into users (firebase_uid) values (${'fb-' + randomUUID()}) returning id`;
    actor = u!.id;
    repo = new DrizzleCatalogRepository({
      client: drizzle(sql, { schema }),
    } as unknown as DbService);
  }, 60_000);

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  }, 60_000);

  describe('migration 0009', () => {
    it('is safe to re-run', async () => {
      await sql.unsafe(read('0009_catalog.sql'));
    });

    it('catalog_norm / catalog_compact behave exactly like the TypeScript helpers', async () => {
      const samples = [
        'Satya Narayan',
        '  Satya-Narayan  Katha! ',
        'सत्यनारायण कथा',
        'गृह-प्रवेश',
        'Kaal Sarp Dosh (Nivaran) / Puja & Havan',
        'a_b.c,d;e:f',
        'it\'s "quoted"',
        'back\\slash',
        'UPPER lower',
        ' -- ',
        '',
        'क़', // composed already by the NFC step in TS; SQL receives NFC input
      ];
      for (const s of samples) {
        const input = s.normalize('NFC');
        const [row] = await sql<{ n: string; c: string }[]>`
          select catalog_norm(${input}) as n, catalog_compact(${input}) as c`;
        expect(row!.n, `norm of ${JSON.stringify(s)}`).toBe(catalogNorm(s));
        expect(row!.c, `compact of ${JSON.stringify(s)}`).toBe(catalogCompact(s));
      }
    });

    it('enables RLS with no policies on every catalog table', async () => {
      const tables = [
        'puja_categories',
        'deities',
        'puja_types',
        'puja_type_modes',
        'puja_type_aliases',
        'puja_type_slug_history',
        'festivals',
        'festival_pujas',
      ];
      const rows = await sql<{ relname: string; relrowsecurity: boolean }[]>`
        select c.relname, c.relrowsecurity from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schemaName} and c.relname in ${sql(tables)}`;
      expect(rows.map((r) => r.relname).sort()).toEqual([...tables].sort());
      expect(rows.every((r) => r.relrowsecurity)).toBe(true);
      const policies =
        await sql`select 1 from pg_policies where schemaname = ${schemaName} and tablename in ${sql(tables)}`;
      expect(policies).toHaveLength(0);
    });

    it('enforces slug, status, mode, price, duration and date constraints', async () => {
      const bad = (q: string) => expect(sql.unsafe(q)).rejects.toThrow(/violates check constraint/);
      await bad(
        `insert into puja_categories (slug, name_en, name_hi) values ('Bad Slug', 'x', 'x')`,
      );
      await bad(`insert into deities (slug, name_en, name_hi) values ('two--hyphens', 'x', 'x')`);
      await bad(
        `insert into puja_types (slug, name_en, name_hi, status) values ('s-1', 'x', 'x', 'live')`,
      );
      await bad(
        `insert into puja_types (slug, name_en, name_hi, faqs) values ('s-2', 'x', 'x', '{}'::jsonb)`,
      );
      await bad(
        `insert into festivals (slug, name_en, name_hi, starts_on, ends_on) values ('f1', 'x', 'x', '2026-02-02', '2026-02-01')`,
      );
      const [p] = await sql<
        { id: string }[]
      >`insert into puja_types (slug, name_en, name_hi) values ('constraint-puja', 'x', 'x') returning id`;
      await bad(
        `insert into puja_type_modes (puja_type_id, mode, duration_minutes) values ('${p!.id}', 'temple', 60)`,
      );
      await bad(
        `insert into puja_type_modes (puja_type_id, mode, duration_minutes) values ('${p!.id}', 'offline', 5)`,
      );
      await bad(
        `insert into puja_type_modes (puja_type_id, mode, duration_minutes, base_price_paise) values ('${p!.id}', 'offline', 60, -1)`,
      );
      await sql.unsafe(
        `insert into puja_type_modes (puja_type_id, mode, duration_minutes) values ('${p!.id}', 'offline', 60)`,
      );
      await expect(
        sql.unsafe(
          `insert into puja_type_modes (puja_type_id, mode, duration_minutes) values ('${p!.id}', 'offline', 90)`,
        ),
      ).rejects.toThrow(/duplicate key/);
    });

    it('the alias trigger fills norm and compact and the unique index works on the normalised form', async () => {
      const [p] = await sql<
        { id: string }[]
      >`insert into puja_types (slug, name_en, name_hi) values ('alias-puja', 'x', 'x') returning id`;
      await sql`insert into puja_type_aliases (puja_type_id, alias) values (${p!.id}, ${'  Satya-Narayan Katha '})`;
      const [a] = await sql<{ alias: string; alias_norm: string; alias_compact: string }[]>`
        select alias, alias_norm, alias_compact from puja_type_aliases where puja_type_id = ${p!.id}`;
      expect(a).toEqual({
        alias: 'Satya-Narayan Katha',
        alias_norm: 'satya narayan katha',
        alias_compact: 'satyanarayankatha',
      });
      await expect(
        sql`insert into puja_type_aliases (puja_type_id, alias) values (${p!.id}, ${'SATYA NARAYAN   KATHA'})`,
      ).rejects.toThrow(/duplicate key/);
    });

    it('updated_at advances on update', async () => {
      const [p] = await sql<
        { id: string; updated_at: Date | string }[]
      >`insert into puja_types (slug, name_en, name_hi) values ('touch-puja', 'x', 'x') returning id, updated_at`;
      await new Promise((r) => setTimeout(r, 20));
      const [q] = await sql<
        { updated_at: Date | string }[]
      >`update puja_types set position = 3 where id = ${p!.id} returning updated_at`;
      // drizzle's postgres-js binding hands timestamps back as strings
      expect(new Date(q!.updated_at).getTime()).toBeGreaterThan(new Date(p!.updated_at).getTime());
    });

    it('staff_permissions accepts catalog.manage (and every TS permission), rejects unknown ones', async () => {
      const [u] = await sql<
        { id: string }[]
      >`insert into users (firebase_uid) values (${'fb-' + randomUUID()}) returning id`;
      for (const permission of PERMISSIONS) {
        await sql`insert into staff_permissions (user_id, permission) values (${u!.id}, ${permission})`;
      }
      await expect(
        sql`insert into staff_permissions (user_id, permission) values (${u!.id}, ${'catalog.destroy'})`,
      ).rejects.toThrow(/violates check constraint/);
    });
  });

  describe('repository: taxonomy', () => {
    it('create / update / soft delete / IN_USE', async () => {
      const t = await repo.createTaxonomyAudited(
        'deities',
        {
          slug: 'ganesha',
          nameEn: 'Ganesha',
          nameHi: 'गणेश',
          descriptionEn: null,
          descriptionHi: null,
          position: 2,
        },
        actor,
        audit('deity.create'),
      );
      expect(t).toMatchObject({ ok: true, value: { slug: 'ganesha', active: true, pujaCount: 0 } });
      const id = (t as { ok: true; value: { id: string } }).value.id;
      expect(
        await repo.createTaxonomyAudited(
          'deities',
          {
            slug: 'ganesha',
            nameEn: 'x',
            nameHi: 'x',
            descriptionEn: null,
            descriptionHi: null,
            position: 0,
          },
          actor,
          audit('deity.create'),
        ),
      ).toEqual({ ok: false, reason: 'slug_taken' });
      const upd = await repo.updateTaxonomyAudited(
        'deities',
        id,
        { nameEn: 'Lord Ganesha', imageKey: 'k.jpg' },
        actor,
        audit('deity.update'),
      );
      expect(upd).toMatchObject({ ok: true, value: { nameEn: 'Lord Ganesha', imageKey: 'k.jpg' } });

      const puja = await repo.createPujaAudited(
        pujaInput({ slug: 'uses-ganesha', deityId: id }),
        actor,
        audit('puja.create'),
      );
      expect(puja.ok).toBe(true);
      expect(
        await repo.deactivateTaxonomyAudited('deities', id, actor, audit('deity.delete')),
      ).toEqual({
        ok: false,
        reason: 'in_use',
      });
      const free = await repo.createTaxonomyAudited(
        'categories',
        {
          slug: 'unused',
          nameEn: 'Unused',
          nameHi: 'अप्रयुक्त',
          descriptionEn: null,
          descriptionHi: null,
          position: 5,
        },
        actor,
        audit('category.create'),
      );
      const freeId = (free as { ok: true; value: { id: string } }).value.id;
      expect(
        await repo.deactivateTaxonomyAudited('categories', freeId, actor, audit('category.delete')),
      ).toMatchObject({
        ok: true,
        value: { active: false },
      });
      expect(
        (await repo.listTaxonomy('categories', { includeInactive: false })).map((c) => c.slug),
      ).not.toContain('unused');
      expect(
        (await repo.listTaxonomy('categories', { includeInactive: true })).map((c) => c.slug),
      ).toContain('unused');
      expect(
        await repo.deactivateTaxonomyAudited('categories', randomUUID(), actor, audit('x')),
      ).toEqual({
        ok: false,
        reason: 'not_found',
      });
    });

    it('rolls the change back when the audit row cannot be written', async () => {
      await expect(
        repo.createTaxonomyAudited(
          'categories',
          {
            slug: 'ghost',
            nameEn: 'G',
            nameHi: 'G',
            descriptionEn: null,
            descriptionHi: null,
            position: 0,
          },
          randomUUID(), // actor does not exist -> FK violation on admin_audit_log
          audit('category.create'),
        ),
      ).rejects.toThrow();
      const rows = await sql`select 1 from puja_categories where slug = 'ghost'`;
      expect(rows).toHaveLength(0);
    });
  });

  describe('repository: pujas', () => {
    it('create, reads with refs / modes / aliases, and audit rows with redacted PII', async () => {
      const cat = await ensureCategory();
      const created = await repo.createPujaAudited(
        pujaInput({ slug: 'read-puja', categoryId: cat, nameEn: 'Read Puja', nameHi: 'रीड पूजा' }),
        actor,
        (_b, after) => ({
          action: 'catalog.puja.create',
          targetType: 'puja',
          targetId: after!.id,
          requestId: 'req-9',
          ip: '203.0.113.7',
          before: null,
          after: { slug: after!.slug, titleEn: after!.nameEn, name: 'Should Be Redacted' },
        }),
      );
      expect(created.ok).toBe(true);
      const id = (created as { ok: true; value: { id: string } }).value.id;
      await repo.replaceModesAudited(
        id,
        [
          { mode: 'online', durationMinutes: 45, basePricePaise: null },
          { mode: 'offline', durationMinutes: 90, basePricePaise: 250_000 },
        ],
        actor,
        audit('puja.modes'),
      );
      await repo.replaceAliasesAudited(
        id,
        ['zeta alias', 'Alpha Alias', 'सत्य'],
        actor,
        audit('puja.aliases'),
      );
      const v = (await repo.findPujaById(id))!;
      expect(v.status).toBe('draft');
      expect(v.category).toMatchObject({ slug: 'katha', nameHi: 'कथा' });
      expect(v.modes.map((m) => m.mode)).toEqual(['offline', 'online']);
      expect(v.aliases).toEqual(['Alpha Alias', 'zeta alias', 'सत्य']);
      const [row] = await sql<
        { actor_user_id: string; after: Record<string, unknown>; request_id: string; ip: string }[]
      >`
        select actor_user_id, after, request_id, ip from admin_audit_log where action = 'catalog.puja.create' and target_id = ${id}`;
      expect(row).toMatchObject({ actor_user_id: actor, request_id: 'req-9' });
      expect(row!.after.slug).toBe('read-puja');
      expect(row!.after.name).toBe('[REDACTED]');
      // draft is invisible to every public read
      expect(await repo.findPublishedPuja('read-puja')).toBeNull();
      expect((await repo.listPublishedSlugs()).map((s) => s.slug)).not.toContain('read-puja');
    });

    it('rejects bad references and taken slugs', async () => {
      expect(
        await repo.createPujaAudited(
          pujaInput({ slug: 'bad-ref', categoryId: randomUUID() }),
          actor,
          audit('x'),
        ),
      ).toEqual({ ok: false, reason: 'bad_reference' });
      await live({ slug: 'taken-slug' });
      expect(
        await repo.createPujaAudited(pujaInput({ slug: 'taken-slug' }), actor, audit('x')),
      ).toEqual({
        ok: false,
        reason: 'slug_taken',
      });
      const rows = await sql`select 1 from puja_types where slug = 'bad-ref'`;
      expect(rows).toHaveLength(0);
    });

    it('publish checks run in the transaction; the first publishedAt sticks; idempotent no-op writes no audit', async () => {
      const created = await repo.createPujaAudited(
        pujaInput({ slug: 'unready', shortDescriptionEn: null }),
        actor,
        audit('puja.create'),
      );
      const id = (created as { ok: true; value: { id: string } }).value.id;
      const unmet = await repo.setPujaStatusAudited(
        id,
        'published',
        ['draft'],
        publishProblems,
        actor,
        audit('puja.publish'),
      );
      expect(unmet).toMatchObject({ ok: false, reason: 'unmet' });
      expect((unmet as { missing: string[] }).missing).toEqual([
        'shortDescriptionEn',
        'category',
        'pricedMode',
      ]);

      const liveId = await live({ slug: 'ready-puja' });
      const first = (await repo.findPujaById(liveId))!;
      expect(first.publishedAt).toBeInstanceOf(Date);
      const before = (await sql`select 1 from admin_audit_log where target_id = 'x'`).length;
      const again = await repo.setPujaStatusAudited(
        liveId,
        'published',
        ['draft'],
        publishProblems,
        actor,
        audit('puja.publish'),
      );
      expect(again).toMatchObject({ ok: true });
      expect((await sql`select 1 from admin_audit_log where target_id = 'x'`).length).toBe(before);
      await repo.setPujaStatusAudited(
        liveId,
        'draft',
        ['published'],
        publishProblems,
        actor,
        audit('puja.unpublish'),
      );
      await repo.setPujaStatusAudited(
        liveId,
        'published',
        ['draft'],
        publishProblems,
        actor,
        audit('puja.publish'),
      );
      expect((await repo.findPujaById(liveId))!.publishedAt!.getTime()).toBe(
        first.publishedAt!.getTime(),
      );
      expect(
        await repo.setPujaStatusAudited(
          randomUUID(),
          'published',
          ['draft'],
          publishProblems,
          actor,
          audit('x'),
        ),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect(
        await repo.setPujaStatusAudited(
          liveId,
          'draft',
          ['draft'],
          publishProblems,
          actor,
          audit('x'),
        ),
      ).toMatchObject({ ok: false, reason: 'invalid_transition', from: 'published' });
    });

    it('a published puja cannot lose its last priced mode', async () => {
      const id = await live({ slug: 'priced-puja' });
      expect(
        await repo.replaceModesAudited(
          id,
          [{ mode: 'online', durationMinutes: 30, basePricePaise: null }],
          actor,
          audit('x'),
        ),
      ).toEqual({ ok: false, reason: 'would_unprice' });
      expect((await repo.findPujaById(id))!.modes[0]).toMatchObject({ basePricePaise: 100_000 });
    });

    it('slug history: old slug resolves to the new one, chains, un-retires, and blocks reuse', async () => {
      const id = await live({ slug: 'old-name' });
      const other = await live({ slug: 'someone-else' });
      expect(
        await repo.updatePujaAudited(id, { slug: 'new-name' }, actor, audit('puja.update')),
      ).toMatchObject({ ok: true });
      expect(await repo.findPublishedPuja('old-name')).toBeNull();
      expect(await repo.findCurrentSlug('old-name')).toBe('new-name');
      await repo.updatePujaAudited(id, { slug: 'newest-name' }, actor, audit('puja.update'));
      expect(await repo.findCurrentSlug('old-name')).toBe('newest-name');
      expect(await repo.findCurrentSlug('new-name')).toBe('newest-name');
      expect(
        await repo.createPujaAudited(pujaInput({ slug: 'old-name' }), actor, audit('x')),
      ).toEqual({ ok: false, reason: 'slug_taken' });
      expect(await repo.updatePujaAudited(other, { slug: 'old-name' }, actor, audit('x'))).toEqual({
        ok: false,
        reason: 'slug_taken',
      });
      expect(
        await repo.updatePujaAudited(other, { slug: 'newest-name' }, actor, audit('x')),
      ).toEqual({ ok: false, reason: 'slug_taken' });
      // back to an own retired slug
      expect(
        await repo.updatePujaAudited(id, { slug: 'old-name' }, actor, audit('puja.update')),
      ).toMatchObject({ ok: true });
      expect(await repo.findCurrentSlug('old-name')).toBeNull();
      expect(await repo.findCurrentSlug('newest-name')).toBe('old-name');
      // once unpublished the retired slugs stop redirecting
      await repo.setPujaStatusAudited(
        id,
        'archived',
        ['draft', 'published'],
        publishProblems,
        actor,
        audit('puja.archive'),
      );
      expect(await repo.findCurrentSlug('newest-name')).toBeNull();
    });

    it('drafts keep no history', async () => {
      const cat = await ensureCategory();
      const c = await repo.createPujaAudited(
        pujaInput({ slug: 'draft-a', categoryId: cat }),
        actor,
        audit('x'),
      );
      const id = (c as { ok: true; value: { id: string } }).value.id;
      await repo.updatePujaAudited(id, { slug: 'draft-b' }, actor, audit('x'));
      expect(await repo.findCurrentSlug('draft-a')).toBeNull();
      expect(await sql`select 1 from puja_type_slug_history where slug = 'draft-a'`).toHaveLength(
        0,
      );
    });

    it('public list: filters, mode, keyset pagination in (position, slug) order', async () => {
      const cat = await repo.createTaxonomyAudited(
        'categories',
        {
          slug: 'paged',
          nameEn: 'Paged',
          nameHi: 'पेज',
          descriptionEn: null,
          descriptionHi: null,
          position: 9,
        },
        actor,
        audit('x'),
      );
      const catId = (cat as { ok: true; value: { id: string } }).value.id;
      for (const [slug, position] of [
        ['pg-b', 1],
        ['pg-a', 1],
        ['pg-c', 2],
        ['pg-d', 3],
      ] as const) {
        await live({ slug, position, categoryId: catId });
      }
      const all = await repo.listPublishedPujas({ categorySlug: 'paged', limit: 10 });
      expect(all.map((p) => p.slug)).toEqual(['pg-a', 'pg-b', 'pg-c', 'pg-d']);
      const page1 = await repo.listPublishedPujas({ categorySlug: 'paged', limit: 2 });
      const last = page1.at(-1)!;
      const page2 = await repo.listPublishedPujas({
        categorySlug: 'paged',
        after: { position: last.position, slug: last.slug },
        limit: 2,
      });
      expect([...page1, ...page2].map((p) => p.slug)).toEqual(['pg-a', 'pg-b', 'pg-c', 'pg-d']);
      expect(
        await repo.listPublishedPujas({ categorySlug: 'paged', mode: 'online', limit: 10 }),
      ).toEqual([]);
      expect(
        (await repo.listPublishedPujas({ categorySlug: 'paged', mode: 'offline', limit: 10 }))
          .length,
      ).toBe(4);
      expect(await repo.listPublishedPujas({ categorySlug: 'nope', limit: 10 })).toEqual([]);
      const counts = await repo.listTaxonomy('categories', { includeInactive: false });
      expect(counts.find((c) => c.slug === 'paged')!.pujaCount).toBe(4);
    });

    it('related: same category first, then same deity, never itself or drafts', async () => {
      const deity = await repo.createTaxonomyAudited(
        'deities',
        {
          slug: 'rel-deity',
          nameEn: 'R',
          nameHi: 'र',
          descriptionEn: null,
          descriptionHi: null,
          position: 0,
        },
        actor,
        audit('x'),
      );
      const deityId = (deity as { ok: true; value: { id: string } }).value.id;
      const cat = await repo.createTaxonomyAudited(
        'categories',
        {
          slug: 'rel-cat',
          nameEn: 'R',
          nameHi: 'र',
          descriptionEn: null,
          descriptionHi: null,
          position: 0,
        },
        actor,
        audit('x'),
      );
      const catId = (cat as { ok: true; value: { id: string } }).value.id;
      const a = await live({ slug: 'rel-a', categoryId: catId, position: 1 });
      await live({ slug: 'rel-b', categoryId: catId, position: 2 });
      await live({ slug: 'rel-c', deityId, position: 3 });
      await repo.createPujaAudited(
        pujaInput({ slug: 'rel-draft', categoryId: catId }),
        actor,
        audit('x'),
      );
      const related = await repo.findRelated(a, catId, deityId, 4);
      expect(related.map((p) => p.slug)).toEqual(['rel-b', 'rel-c']);
    });

    it('lists admin pujas by status and text with a slug cursor and the priced flag', async () => {
      const draft = (await repo.listAdminPujas({ status: 'draft', limit: 100 })).map((p) => p.slug);
      expect(draft).toEqual(expect.arrayContaining(['read-puja', 'unready']));
      expect(draft).not.toContain('ready-puja');
      const found = await repo.listAdminPujas({ q: 'ready', limit: 100 });
      expect(found.map((p) => p.slug).sort()).toEqual(['ready-puja', 'unready']);
      expect(found.find((p) => p.slug === 'ready-puja')!.priced).toBe(true);
      expect(found.find((p) => p.slug === 'unready')!.priced).toBe(false);
      const [first] = await repo.listAdminPujas({ limit: 1 });
      const next = await repo.listAdminPujas({ afterSlug: first!.slug, limit: 1 });
      expect(next[0]!.slug > first!.slug).toBe(true);
      // LIKE wildcards in the query are literal
      expect(await repo.listAdminPujas({ q: '%', limit: 100 })).toEqual([]);
    });
  });

  describe('repository: festivals', () => {
    it('create with ordered links, update links, publish filter, delete', async () => {
      const a = await live({ slug: 'fest-a' });
      const b = await live({ slug: 'fest-b' });
      const created = await repo.createFestivalAudited(
        {
          slug: 'diwali',
          nameEn: 'Diwali',
          nameHi: 'दीपावली',
          descriptionEn: null,
          descriptionHi: null,
          startsOn: '2026-11-08',
          endsOn: '2026-11-12',
          published: false,
          pujaIds: [b, a],
        },
        actor,
        audit('festival.create'),
      );
      expect(created).toMatchObject({
        ok: true,
        value: { pujaIds: [b, a], startsOn: '2026-11-08' },
      });
      const id = (created as { ok: true; value: { id: string } }).value.id;
      expect(await repo.findPublishedFestival('diwali')).toBeNull();
      await repo.updateFestivalAudited(
        id,
        { published: true, pujaIds: [a] },
        actor,
        audit('festival.update'),
      );
      expect((await repo.findPublishedFestival('diwali'))!.pujaIds).toEqual([a]);
      expect((await repo.listPublishedFestivals()).map((f) => f.slug)).toContain('diwali');
      expect(
        await repo.updateFestivalAudited(id, { pujaIds: [randomUUID()] }, actor, audit('x')),
      ).toEqual({ ok: false, reason: 'bad_reference' });
      expect((await repo.findFestivalById(id))!.pujaIds).toEqual([a]); // unchanged: rolled back
      expect(
        await repo.createFestivalAudited(
          {
            slug: 'diwali',
            nameEn: 'x',
            nameHi: 'x',
            descriptionEn: null,
            descriptionHi: null,
            startsOn: '2026-01-01',
            endsOn: '2026-01-01',
            published: false,
            pujaIds: [],
          },
          actor,
          audit('x'),
        ),
      ).toEqual({ ok: false, reason: 'slug_taken' });
      expect(await repo.deleteFestivalAudited(id, actor, audit('festival.delete'))).toMatchObject({
        ok: true,
      });
      expect(await repo.findFestivalById(id)).toBeNull();
      expect(await sql`select 1 from festival_pujas where festival_id = ${id}`).toHaveLength(0);
      // the pujas themselves survive
      expect(await repo.findPublishedPuja('fest-a')).not.toBeNull();
    });
  });

  describe('search ranking (real pg_trgm)', () => {
    const search = async (q: string, limit = 8) =>
      (
        await repo.searchPublishedPujas({ norm: catalogNorm(q), compact: catalogCompact(q), limit })
      ).map((h) => ({
        slug: h.puja.slug,
        alias: h.matchedAlias,
        score: h.score,
      }));

    beforeAll(async () => {
      await live(
        {
          slug: 'satyanarayan-katha',
          nameEn: 'Satyanarayan Katha',
          nameHi: 'सत्यनारायण कथा',
          position: 1,
        },
        ['satya narayan', 'satyanarayana', 'सत्यनारायण', 'satyanarayan puja'],
      );
      await live(
        { slug: 'griha-pravesh', nameEn: 'Griha Pravesh', nameHi: 'गृह प्रवेश', position: 2 },
        ['housewarming', 'grihpravesh', 'गृहप्रवेश'],
      );
      await live(
        { slug: 'rudrabhishek', nameEn: 'Rudrabhishek', nameHi: 'रुद्राभिषेक', position: 3 },
        ['rudra abhishek', 'रुद्र अभिषेक'],
      );
      await live({ slug: 'ganesh-puja', nameEn: 'Ganesh Puja', nameHi: 'गणेश पूजा', position: 4 }, [
        'ganpati puja',
        'गणपति पूजा',
      ]);
      await live(
        {
          slug: 'maha-mrityunjaya-jaap',
          nameEn: 'Maha Mrityunjaya Jaap',
          nameHi: 'महामृत्युंजय जाप',
          position: 5,
        },
        ['mahamrityunjay', 'महा मृत्युंजय'],
      );
      // an unpublished puja with a juicy alias must never be returned
      const cat = await ensureCategory();
      const hidden = await repo.createPujaAudited(
        pujaInput({
          slug: 'hidden-satya',
          categoryId: cat,
          nameEn: 'Hidden Satya',
          nameHi: 'छिपा',
        }),
        actor,
        audit('x'),
      );
      await repo.replaceAliasesAudited(
        (hidden as { ok: true; value: { id: string } }).value.id,
        ['satya secret'],
        actor,
        audit('x'),
      );
    }, 120_000);

    it('English prefix', async () => {
      const r = await search('satya');
      expect(r[0]!.slug).toBe('satyanarayan-katha');
      expect(r.map((x) => x.slug)).not.toContain('hidden-satya');
    });

    it('typos', async () => {
      expect((await search('satynarayan'))[0]!.slug).toBe('satyanarayan-katha');
      expect((await search('rudrabishek'))[0]!.slug).toBe('rudrabhishek');
      expect((await search('ganesha puja'))[0]!.slug).toBe('ganesh-puja');
      expect((await search('mrityunjay'))[0]!.slug).toBe('maha-mrityunjaya-jaap');
    });

    it('spaces, hyphens, case and word order of transliterations', async () => {
      for (const q of ['Satya Narayan', 'satya-narayan', 'SATYANARAYAN', 'satyanarayan katha']) {
        expect((await search(q))[0]!.slug, q).toBe('satyanarayan-katha');
      }
      expect((await search('rudra abhishek'))[0]!.slug).toBe('rudrabhishek');
    });

    it('Devanagari names, prefixes and aliases', async () => {
      expect((await search('सत्यनारायण'))[0]!.slug).toBe('satyanarayan-katha');
      expect((await search('गृह'))[0]!.slug).toBe('griha-pravesh');
      expect((await search('गृहप्रवेश'))[0]!.slug).toBe('griha-pravesh');
      expect((await search('रुद्र'))[0]!.slug).toBe('rudrabhishek');
      expect((await search('गणपति'))[0]).toMatchObject({ slug: 'ganesh-puja', alias: 'गणपति पूजा' });
    });

    it('reports the alias that matched, and none when the name matched', async () => {
      expect((await search('housewarming'))[0]).toMatchObject({
        slug: 'griha-pravesh',
        alias: 'housewarming',
      });
      expect((await search('ganpati'))[0]).toMatchObject({
        slug: 'ganesh-puja',
        alias: 'ganpati puja',
      });
      expect((await search('Rudrabhishek'))[0]).toMatchObject({
        slug: 'rudrabhishek',
        alias: null,
      });
    });

    it('orders by score, never returns unrelated pujas, honours the limit, treats % and _ literally', async () => {
      const r = await search('satya');
      expect(r.every((x, i) => i === 0 || r[i - 1]!.score >= x.score)).toBe(true);
      expect(await search('zzzzqqqq')).toEqual([]);
      expect(await search('%%')).toEqual([]);
      expect(await search('_')).toEqual([]);
      expect((await search('puja', 1)).length).toBe(1);
    });
  });
});

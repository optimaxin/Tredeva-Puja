import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres, { type Sql } from 'postgres';
import { validateEnv } from '../src/config/env.js';
import type { DbService } from '../src/db/db.module.js';
import { PincodeCache } from '../src/modules/geo/pincode-cache.js';
import { PincodeService } from '../src/modules/geo/pincode.service.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres. Applies
 * infra/supabase/migrations/0003_pincode_cache.sql into a throwaway schema, checks the table
 * constraints, and round-trips rows through the real PincodeCache / PincodeService code.
 * The schema is dropped afterwards. Never point this at a database you care about.
 */
const url = process.env.TEST_DATABASE_URL;
const migration = () =>
  readFileSync(
    resolve(import.meta.dirname, '../../infra/supabase/migrations/0003_pincode_cache.sql'),
    'utf8',
  );

describe.skipIf(!url)('pincode_cache (real Postgres)', { timeout: 60_000 }, () => {
  const schemaName = `pc_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let cache: PincodeCache;

  beforeAll(async () => {
    admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
    await admin.unsafe(`create schema ${schemaName}`);
    sql = postgres(url as string, {
      max: 4,
      prepare: false,
      onnotice: () => undefined,
      connection: { search_path: schemaName },
    });
    await sql.unsafe(migration());
    cache = new PincodeCache({ sql } as unknown as DbService);
  });

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  it('is idempotent (re-applying does not fail)', async () => {
    await expect(sql.unsafe(migration())).resolves.toBeDefined();
  });

  it('has RLS enabled and no policies (deny-all)', async () => {
    const rls = await sql<{ relname: string; relrowsecurity: boolean }[]>`
      select c.relname, c.relrowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schemaName} and c.relkind = 'r'`;
    expect(rls).toEqual([{ relname: 'pincode_cache', relrowsecurity: true }]);
    expect(await sql`select 1 from pg_policies where schemaname = ${schemaName}`).toHaveLength(0);
  });

  it('enforces the pincode format, the source list, the primary key and not-null places', async () => {
    const insert = (pin: string, source: string, places = '[]') =>
      sql.unsafe(
        `insert into pincode_cache (pincode, source, places) values ('${pin}', '${source}', '${places}')`,
      );
    await expect(insert('011001', 'aws')).rejects.toMatchObject({
      constraint_name: 'pincode_cache_pincode_check',
    });
    await expect(insert('4110', 'aws')).rejects.toMatchObject({
      constraint_name: 'pincode_cache_pincode_check',
    });
    await expect(insert('41100a', 'aws')).rejects.toMatchObject({
      constraint_name: 'pincode_cache_pincode_check',
    });
    await expect(insert('411001', 'google')).rejects.toMatchObject({
      constraint_name: 'pincode_cache_source_check',
    });
    await insert('411001', 'aws');
    await expect(insert('411001', 'indiapost')).rejects.toMatchObject({ code: '23505' });
    await expect(
      sql`insert into pincode_cache (pincode, source, places) values ('411002', 'aws', null)`,
    ).rejects.toMatchObject({ code: '23502' });
    const [row] = await sql<
      { places: unknown; state: string | null; fetched_at: Date }[]
    >`select places, state, fetched_at from pincode_cache where pincode = '411001'`;
    expect(row?.places).toEqual([]); // default
    expect(row?.state).toBeNull();
    expect(row?.fetched_at).toBeInstanceOf(Date);
    await sql`delete from pincode_cache`;
  });

  it('upserts and reads back through PincodeCache (jsonb round trip, overwrite)', async () => {
    expect(await cache.get('411001')).toBeNull();
    await cache.put(
      '411001',
      { state: 'Maharashtra', district: 'Pune', places: ['Camp', 'Pune'] },
      'indiapost',
    );
    const first = await cache.get('411001');
    expect(first).toMatchObject({
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Pune'],
      source: 'indiapost',
    });
    expect(Date.now() - (first?.fetchedAt.getTime() ?? 0)).toBeLessThan(60_000);

    await cache.put('411001', { state: null, district: null, places: [] }, 'aws');
    expect(await cache.get('411001')).toMatchObject({
      state: null,
      district: null,
      places: [],
      source: 'aws',
    });
    expect(await sql`select 1 from pincode_cache`).toHaveLength(1);
  });

  it('a failing write (bad PIN) is swallowed by PincodeCache', async () => {
    await expect(
      cache.put('000000', { state: null, district: null, places: [] }, 'aws'),
    ).resolves.toBeUndefined();
    expect(await cache.get('000000')).toBeNull();
  });

  it('PincodeService serves a stored row as source "cache" and treats a 91 day old row as stale', async () => {
    await cache.put(
      '560001',
      { state: 'Karnataka', district: 'Bengaluru', places: ['GPO'] },
      'aws',
    );
    const env = validateEnv({});
    const service = new PincodeService(env, cache);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect(await service.lookup('560001')).toMatchObject({
        state: 'Karnataka',
        places: ['GPO'],
        source: 'cache',
      });
      expect(fetchMock).not.toHaveBeenCalled();

      await sql`update pincode_cache set fetched_at = now() - interval '91 days' where pincode = '560001'`;
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              Status: 'Success',
              PostOffice: [{ Name: 'Bangalore GPO', District: 'Bengaluru', State: 'Karnataka' }],
            },
          ]),
        ),
      );
      const fresh = await new PincodeService(env, cache).lookup('560001');
      expect(fresh).toMatchObject({ source: 'indiapost', places: ['Bangalore GPO', 'Bengaluru'] });
      expect(await cache.get('560001')).toMatchObject({ source: 'indiapost' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

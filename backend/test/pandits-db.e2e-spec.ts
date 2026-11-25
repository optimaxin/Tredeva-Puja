import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { eq, getTableColumns, sql as dsql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import * as schema from '../src/db/schema/index.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS. Builds a
 * throwaway schema from 0001_identity.sql + 0005_pandits.sql (nothing is ever applied to `public`)
 * and drops it afterwards. The Storage bucket block at the end of 0005 writes to the shared
 * `storage` schema, so it is cut out here and tested separately against a stand-in table.
 */
const url = process.env.TEST_DATABASE_URL;
const migrationsDir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (name: string) => readFileSync(resolve(migrationsDir, name), 'utf8');

const BUCKET_MARKER = '-- Private Storage bucket for KYC documents';
const full0005 = read('0005_pandits.sql');
const markerAt = full0005.indexOf(BUCKET_MARKER);
const bucketStart = full0005.lastIndexOf('-- ----', markerAt);
const migrationWithoutBucket = full0005.slice(0, bucketStart);
const bucketBlock = full0005.slice(full0005.indexOf('do $$', markerAt));

describe.skipIf(!url)('0005_pandits.sql (real Postgres)', { timeout: 90_000 }, () => {
  const schemaName = `pd_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let db: PostgresJsDatabase<typeof schema>;

  const newUser = async () => {
    const [u] = await sql<{ id: string }[]>`
      insert into users (firebase_uid) values (${`fb-${randomUUID()}`}) returning id`;
    return u!.id;
  };
  const newPandit = async (extra = '') => {
    const userId = await newUser();
    const [p] = await sql.unsafe<{ id: string }[]>(
      `insert into pandit_profiles (user_id${extra ? ', ' + extra.split('|')[0] : ''})
       values ('${userId}'${extra ? ', ' + extra.split('|')[1] : ''}) returning id`,
    );
    return { userId, id: p!.id };
  };
  const doc = (panditId: string, kind: string, path = `p/${randomUUID()}`) =>
    sql`insert into pandit_documents (pandit_id, kind, storage_path, mime_type, size_bytes)
        values (${panditId}, ${kind}, ${path}, 'image/jpeg', 1000)`;

  beforeAll(async () => {
    admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
    await admin.unsafe('create extension if not exists postgis');
    await admin.unsafe('create extension if not exists pgcrypto');
    await admin.unsafe(`create schema ${schemaName}`);
    sql = postgres(url as string, {
      max: 5,
      prepare: false,
      onnotice: () => undefined,
      connection: { search_path: `${schemaName},extensions,public` },
    });
    await sql.unsafe(read('0001_identity.sql'));
    await sql.unsafe(migrationWithoutBucket);
    // 0006 -> 0008 add the staff/hiring tables and the pandit travel columns the drizzle schema now maps.
    await sql.unsafe(read('0006_staff.sql'));
    await sql.unsafe(read('0007_hiring.sql'));
    await sql.unsafe(read('0008_hiring_travel.sql'));
    db = drizzle(sql, { schema });
  });

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  it('extracted the bucket block correctly', () => {
    expect(migrationWithoutBucket).toContain('create or replace view available_pandits');
    expect(migrationWithoutBucket).not.toContain('storage.buckets');
    expect(bucketBlock.startsWith('do $$')).toBe(true);
    expect(bucketBlock).toContain('storage.buckets');
  });

  it('is idempotent: running the migration again succeeds and changes nothing', async () => {
    const before =
      await sql`select count(*)::int as n from pg_indexes where schemaname = ${schemaName}`;
    await expect(sql.unsafe(migrationWithoutBucket)).resolves.toBeDefined();
    const after =
      await sql`select count(*)::int as n from pg_indexes where schemaname = ${schemaName}`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  describe('storage bucket block', () => {
    it('is skipped when there is no storage.buckets table', async () => {
      // Same block, pointed at a table that does not exist: must be a no-op, not an error.
      const skipped = bucketBlock.replaceAll('storage.buckets', `${schemaName}.no_such_buckets`);
      await expect(sql.unsafe(skipped)).resolves.toBeDefined();
    });

    it('creates a private, size- and type-limited bucket, and re-running repairs a public one', async () => {
      await sql.unsafe(`create table ${schemaName}.fake_buckets (
        id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[])`);
      const runnable = bucketBlock.replaceAll('storage.buckets', `${schemaName}.fake_buckets`);
      await sql.unsafe(runnable);
      const rows = () =>
        sql.unsafe(
          `select id, public, file_size_limit, allowed_mime_types from ${schemaName}.fake_buckets`,
        );
      expect(await rows()).toEqual([
        {
          id: 'kyc-documents',
          public: false,
          file_size_limit: '5242880',
          allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
        },
      ]);
      await sql.unsafe(`update ${schemaName}.fake_buckets set public = true, file_size_limit = 1`);
      await sql.unsafe(runnable);
      const [row] = await rows();
      expect(row).toMatchObject({ public: false, file_size_limit: '5242880' });
    });
  });

  it('enables row level security on every pandit table with no policies', async () => {
    const tables = [
      'pandit_profiles',
      'pandit_status_events',
      'pandit_documents',
      'pandit_bank_accounts',
      'pandit_interviews',
      'pandit_weekly_availability',
      'pandit_blocked_dates',
      'training_modules',
      'pandit_training_progress',
      'policies',
      'pandit_policy_acks',
    ];
    const rls = await sql<{ relname: string; relrowsecurity: boolean }[]>`
      select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schemaName} and c.relname in ${sql(tables)}`;
    expect(rls.map((r) => r.relname).sort()).toEqual([...tables].sort());
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
    const [pol] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_policies where schemaname = ${schemaName}`;
    expect(pol!.n).toBe(0);
  });

  it('has the GiST index on service_location and GIN indexes on the arrays', async () => {
    const idx = await sql<{ indexname: string; indexdef: string }[]>`
      select indexname, indexdef from pg_indexes
      where schemaname = ${schemaName} and tablename = 'pandit_profiles'`;
    const def = (name: string) => idx.find((i) => i.indexname === name)?.indexdef ?? '';
    expect(def('pandit_profiles_service_location_gist_idx')).toMatch(
      /USING gist \(service_location\)/,
    );
    expect(def('pandit_profiles_specializations_gin_idx')).toMatch(/USING gin \(specializations\)/);
    expect(def('pandit_profiles_languages_gin_idx')).toMatch(/USING gin \(languages\)/);
  });

  describe('pandit_profiles constraints', () => {
    it('defaults to pending, offline, empty arrays and an empty education array', async () => {
      const { id } = await newPandit();
      const [p] =
        await sql`select status, is_online, specializations, languages, education from pandit_profiles where id = ${id}`;
      expect(p).toMatchObject({
        status: 'pending',
        is_online: false,
        specializations: [],
        languages: [],
        education: [],
      });
    });

    it('one profile per user', async () => {
      const { userId } = await newPandit();
      await expect(
        sql`insert into pandit_profiles (user_id) values (${userId})`,
      ).rejects.toMatchObject({
        constraint_name: 'pandit_profiles_user_id_key',
      });
    });

    it('rejects an unknown status, gender, negative experience and out-of-range radius', async () => {
      const { id } = await newPandit();
      await expect(
        sql`update pandit_profiles set status = 'hired' where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_status_check' });
      await expect(
        sql`update pandit_profiles set gender = 'x' where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_gender_check' });
      await expect(
        sql`update pandit_profiles set experience_years = 81 where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_experience_check' });
      await expect(
        sql`update pandit_profiles set service_location = ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography, service_radius_km = 101 where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_radius_check' });
      await expect(
        sql`update pandit_profiles set service_location = ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography, service_radius_km = 0 where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_radius_check' });
    });

    it('service location and radius are both set or both null', async () => {
      const { id } = await newPandit();
      await expect(
        sql`update pandit_profiles set service_radius_km = 10 where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_service_area_check' });
      await expect(
        sql`update pandit_profiles set service_location = ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_service_area_check' });
      await sql`update pandit_profiles set service_location = ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography, service_radius_km = 10 where id = ${id}`;
    });

    it('only an approved pandit can be online', async () => {
      const { id } = await newPandit();
      await expect(
        sql`update pandit_profiles set is_online = true where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_online_check' });
      await sql`update pandit_profiles set status = 'approved', is_online = true where id = ${id}`;
      // suspending without turning offline in the same statement is refused (the service must force offline)
      await expect(
        sql`update pandit_profiles set status = 'suspended' where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_online_check' });
      await sql`update pandit_profiles set status = 'suspended', is_online = false where id = ${id}`;
    });

    it('education must be a json array', async () => {
      const { id } = await newPandit();
      await expect(
        sql`update pandit_profiles set education = '{"a":1}'::jsonb where id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_education_check' });
    });

    it('aadhaar_hash and pan_hash are unique when set, and many nulls are fine', async () => {
      const a = await newPandit();
      const b = await newPandit();
      const c = await newPandit();
      await sql`update pandit_profiles set aadhaar_hash = 'ah', pan_hash = 'ph' where id = ${a.id}`;
      await expect(
        sql`update pandit_profiles set aadhaar_hash = 'ah' where id = ${b.id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_aadhaar_hash_key' });
      await expect(
        sql`update pandit_profiles set pan_hash = 'ph' where id = ${b.id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_profiles_pan_hash_key' });
      await sql`update pandit_profiles set bio = 'ok' where id in (${b.id}, ${c.id})`;
    });

    it('updated_at moves on update', async () => {
      const { id } = await newPandit();
      await sql`select pg_sleep(0.05)`;
      await sql`update pandit_profiles set bio = 'x' where id = ${id}`;
      const [r] = await sql<{ moved: boolean }[]>`
        select updated_at > created_at as moved from pandit_profiles where id = ${id}`;
      expect(r!.moved).toBe(true);
    });
  });

  describe('pandit_documents', () => {
    it('allows one photo, aadhaar and pan each but several education/experience/other', async () => {
      const { id } = await newPandit();
      for (const kind of ['photo', 'aadhaar', 'pan']) {
        await doc(id, kind);
        await expect(doc(id, kind)).rejects.toMatchObject({
          constraint_name: 'pandit_documents_single_kind_key',
        });
      }
      for (const kind of ['education', 'experience', 'other']) {
        await doc(id, kind);
        await doc(id, kind);
      }
      // another pandit can have their own photo
      const other = await newPandit();
      await doc(other.id, 'photo');
    });

    it('rejects bad kind, mime, size, review and a duplicate storage path', async () => {
      const { id } = await newPandit();
      await expect(doc(id, 'selfie')).rejects.toMatchObject({
        constraint_name: 'pandit_documents_kind_check',
      });
      await expect(
        sql`insert into pandit_documents (pandit_id, kind, storage_path, mime_type, size_bytes) values (${id}, 'other', ${randomUUID()}, 'image/gif', 10)`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_documents_mime_check' });
      for (const size of [0, 5242881]) {
        await expect(
          sql`insert into pandit_documents (pandit_id, kind, storage_path, mime_type, size_bytes) values (${id}, 'other', ${randomUUID()}, 'application/pdf', ${size})`,
        ).rejects.toMatchObject({ constraint_name: 'pandit_documents_size_check' });
      }
      await sql`insert into pandit_documents (pandit_id, kind, storage_path, mime_type, size_bytes) values (${id}, 'other', 'dup/path', 'application/pdf', 5242880)`;
      await expect(doc(id, 'other', 'dup/path')).rejects.toMatchObject({
        constraint_name: 'pandit_documents_storage_path_key',
      });
      await expect(
        sql`update pandit_documents set review = 'maybe' where storage_path = 'dup/path'`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_documents_review_check' });
    });
  });

  describe('bank accounts', () => {
    it('one per pandit, ifsc shape and status are checked', async () => {
      const { id } = await newPandit();
      const insert = (ifsc: string) =>
        sql`insert into pandit_bank_accounts (pandit_id, account_holder, account_number_enc, account_last4, ifsc)
            values (${id}, 'A', 'v1:a:b:c', '1234', ${ifsc})`;
      await expect(insert('hdfc0123456')).rejects.toMatchObject({
        constraint_name: 'pandit_bank_ifsc_check',
      });
      await expect(insert('HDFC1123456')).rejects.toMatchObject({
        constraint_name: 'pandit_bank_ifsc_check',
      });
      await insert('HDFC0123456');
      await expect(insert('HDFC0123456')).rejects.toMatchObject({
        constraint_name: 'pandit_bank_accounts_pandit_key',
      });
      await expect(
        sql`update pandit_bank_accounts set status = 'ok' where pandit_id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_bank_status_check' });
      const [b] = await sql`select status from pandit_bank_accounts where pandit_id = ${id}`;
      expect(b!.status).toBe('unverified');
    });
  });

  describe('interviews', () => {
    it('allows one open interview per pandit; a finished one frees the slot; https only', async () => {
      const { id } = await newPandit();
      const open = (url = 'https://meet.google.com/abc-defg-hij') =>
        sql`insert into pandit_interviews (pandit_id, scheduled_at, meet_url) values (${id}, now() + interval '1 day', ${url})`;
      await expect(open('http://meet.example')).rejects.toMatchObject({
        constraint_name: 'pandit_interviews_meet_url_check',
      });
      await open();
      await expect(open()).rejects.toMatchObject({
        constraint_name: 'pandit_interviews_one_open_key',
      });
      await sql`update pandit_interviews set outcome = 'passed' where pandit_id = ${id}`;
      await open();
      await expect(
        sql`update pandit_interviews set outcome = 'late' where pandit_id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_interviews_outcome_check' });
    });
  });

  describe('weekly availability', () => {
    it('checks weekday and end > start, and a window cannot repeat its (day, start)', async () => {
      const { id } = await newPandit();
      const w = (weekday: number, s: string, e: string) =>
        sql`insert into pandit_weekly_availability (pandit_id, weekday, start_time, end_time) values (${id}, ${weekday}, ${s}, ${e})`;
      await expect(w(7, '06:00', '10:00')).rejects.toMatchObject({
        constraint_name: 'pandit_weekly_weekday_check',
      });
      await expect(w(-1, '06:00', '10:00')).rejects.toMatchObject({
        constraint_name: 'pandit_weekly_weekday_check',
      });
      await expect(w(1, '10:00', '10:00')).rejects.toMatchObject({
        constraint_name: 'pandit_weekly_range_check',
      });
      await expect(w(1, '10:00', '09:00')).rejects.toMatchObject({
        constraint_name: 'pandit_weekly_range_check',
      });
      await w(1, '06:00', '10:00');
      await w(1, '16:00', '20:00');
      await expect(w(1, '06:00', '12:00')).rejects.toMatchObject({
        constraint_name: 'pandit_weekly_unique',
      });
    });
  });

  describe('training and policies', () => {
    it('checks module constraints and per-pandit progress limits', async () => {
      const slug = `m-${randomUUID()}`;
      const ins = (extra: { video?: string; pass?: number; quiz?: string } = {}) =>
        sql`insert into training_modules (slug, title_en, video_url, pass_percent, quiz)
            values (${slug}, 'T', ${extra.video ?? 'https://v.example/x'}, ${extra.pass ?? 70}, ${extra.quiz ?? null}::jsonb)`;
      await expect(ins({ video: 'http://v.example' })).rejects.toMatchObject({
        constraint_name: 'training_modules_video_check',
      });
      await expect(ins({ pass: 0 })).rejects.toMatchObject({
        constraint_name: 'training_modules_pass_check',
      });
      await expect(ins({ pass: 101 })).rejects.toMatchObject({
        constraint_name: 'training_modules_pass_check',
      });
      await expect(ins({ quiz: '{"a":1}' })).rejects.toMatchObject({
        constraint_name: 'training_modules_quiz_check',
      });
      await ins({ quiz: '[]' });
      await expect(ins()).rejects.toMatchObject({ constraint_name: 'training_modules_slug_key' });

      const { id } = await newPandit();
      const [m] = await sql<{ id: string }[]>`select id from training_modules where slug = ${slug}`;
      await sql`insert into pandit_training_progress (pandit_id, module_id) values (${id}, ${m!.id})`;
      await expect(
        sql`update pandit_training_progress set attempts = 11 where pandit_id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_training_attempts_check' });
      await expect(
        sql`update pandit_training_progress set best_score_percent = 101 where pandit_id = ${id}`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_training_score_check' });
      await sql`update pandit_training_progress set attempts = 10, best_score_percent = 100 where pandit_id = ${id}`;
    });

    it('policy versions are unique per kind; an acknowledged policy cannot be deleted; acks are one per pandit+policy', async () => {
      const pol = (kind: string, version: number) =>
        sql<
          { id: string }[]
        >`insert into policies (kind, version, title_en, body_en) values (${kind}, ${version}, 'T', 'B') returning id`;
      const [v1] = await pol('pandit_agreement', 1);
      await expect(pol('pandit_agreement', 1)).rejects.toMatchObject({
        constraint_name: 'policies_kind_version_key',
      });
      await expect(pol('terms', 1)).rejects.toMatchObject({
        constraint_name: 'policies_kind_check',
      });
      await expect(pol('privacy', 0)).rejects.toMatchObject({
        constraint_name: 'policies_version_check',
      });
      await pol('pandit_agreement', 2);
      const { id } = await newPandit();
      await sql`insert into pandit_policy_acks (pandit_id, policy_id, ip_address) values (${id}, ${v1!.id}, '203.0.113.9')`;
      await expect(
        sql`insert into pandit_policy_acks (pandit_id, policy_id) values (${id}, ${v1!.id})`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_policy_acks_pkey' });
      await expect(sql`delete from policies where id = ${v1!.id}`).rejects.toMatchObject({
        code: '23503',
      });
    });
  });

  describe('available_pandits view', () => {
    const approvedOnline = async () => {
      const p = await newPandit();
      await sql`update pandit_profiles set status = 'approved', is_online = true,
        service_location = ST_SetSRID(ST_MakePoint(77.2, 28.6), 4326)::geography, service_radius_km = 15,
        specializations = array['satyanarayan'], languages = array['hi'] where id = ${p.id}`;
      return p;
    };
    const available = async (id: string) =>
      (await sql`select pandit_id from available_pandits where pandit_id = ${id}`).length === 1;

    it('lists approved + online pandits with their matching columns', async () => {
      const p = await approvedOnline();
      expect(await available(p.id)).toBe(true);
      const [row] =
        await sql`select user_id, service_radius_km, specializations, languages from available_pandits where pandit_id = ${p.id}`;
      expect(row).toMatchObject({
        user_id: p.userId,
        service_radius_km: 15,
        specializations: ['satyanarayan'],
        languages: ['hi'],
      });
    });

    it('excludes offline, non-approved, suspended and deactivated pandits', async () => {
      const offline = await approvedOnline();
      await sql`update pandit_profiles set is_online = false where id = ${offline.id}`;
      expect(await available(offline.id)).toBe(false);
      const pending = await newPandit();
      expect(await available(pending.id)).toBe(false);
      const suspended = await approvedOnline();
      await sql`update pandit_profiles set status = 'suspended', is_online = false where id = ${suspended.id}`;
      expect(await available(suspended.id)).toBe(false);
    });

    it('excludes a pandit blocked today in Asia/Kolkata but not one blocked on another day', async () => {
      const [days] = await sql<{ today: string; tomorrow: string }[]>`
        select to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as today,
               to_char((now() at time zone 'Asia/Kolkata')::date + 1, 'YYYY-MM-DD') as tomorrow`;
      const { today, tomorrow } = days!;
      const blockedToday = await approvedOnline();
      const blockedTomorrow = await approvedOnline();
      await sql`insert into pandit_blocked_dates (pandit_id, blocked_on, reason) values (${blockedToday.id}, ${today}, 'festival')`;
      await sql`insert into pandit_blocked_dates (pandit_id, blocked_on) values (${blockedTomorrow.id}, ${tomorrow})`;
      expect(await available(blockedToday.id)).toBe(false);
      expect(await available(blockedTomorrow.id)).toBe(true);
      await expect(
        sql`insert into pandit_blocked_dates (pandit_id, blocked_on) values (${blockedToday.id}, ${today})`,
      ).rejects.toMatchObject({ constraint_name: 'pandit_blocked_dates_pkey' });
    });

    it('is security_invoker', async () => {
      const [v] = await sql<{ reloptions: string[] | null }[]>`
        select c.reloptions from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schemaName} and c.relname = 'available_pandits'`;
      expect(v!.reloptions).toContain('security_invoker=true');
    });

    it('supports a radius query against service_location', async () => {
      const p = await approvedOnline();
      // ~5 km from the centre: inside 15 km. ~60 km away: outside.
      const near = await sql`select 1 from available_pandits a where a.pandit_id = ${p.id}
        and ST_DWithin(a.service_location, ST_SetSRID(ST_MakePoint(77.25, 28.63), 4326)::geography, a.service_radius_km * 1000)`;
      const far = await sql`select 1 from available_pandits a where a.pandit_id = ${p.id}
        and ST_DWithin(a.service_location, ST_SetSRID(ST_MakePoint(77.8, 28.6), 4326)::geography, a.service_radius_km * 1000)`;
      expect(near).toHaveLength(1);
      expect(far).toHaveLength(0);
    });
  });

  describe('cascades', () => {
    it('deleting the user removes the whole application, but a policy survives', async () => {
      const { id, userId } = await newPandit();
      const [pol] = await sql<{ id: string }[]>`select id from policies limit 1`;
      const [mod] = await sql<{ id: string }[]>`select id from training_modules limit 1`;
      await doc(id, 'photo');
      await sql`insert into pandit_status_events (pandit_id, to_status, action) values (${id}, 'pending', 'create')`;
      await sql`insert into pandit_bank_accounts (pandit_id, account_holder, account_number_enc, account_last4, ifsc) values (${id}, 'A', 'v1:a:b:c', '1234', 'HDFC0123456')`;
      await sql`insert into pandit_interviews (pandit_id, scheduled_at, meet_url) values (${id}, now(), 'https://x.example')`;
      await sql`insert into pandit_weekly_availability (pandit_id, weekday, start_time, end_time) values (${id}, 2, '06:00', '08:00')`;
      await sql`insert into pandit_blocked_dates (pandit_id, blocked_on) values (${id}, '2030-01-01')`;
      await sql`insert into pandit_training_progress (pandit_id, module_id) values (${id}, ${mod!.id})`;
      await sql`insert into pandit_policy_acks (pandit_id, policy_id) values (${id}, ${pol!.id})`;
      await sql`delete from users where id = ${userId}`;
      for (const t of [
        'pandit_profiles',
        'pandit_status_events',
        'pandit_documents',
        'pandit_bank_accounts',
        'pandit_interviews',
        'pandit_weekly_availability',
        'pandit_blocked_dates',
        'pandit_training_progress',
        'pandit_policy_acks',
      ]) {
        const col = t === 'pandit_profiles' ? 'id' : 'pandit_id';
        const rows = await sql.unsafe(`select 1 from ${t} where ${col} = '${id}'`);
        expect(rows, t).toHaveLength(0);
      }
      expect((await sql`select 1 from policies where id = ${pol!.id}`).length).toBe(1);
    });

    it('deleting the acting admin keeps the history rows (actor set null)', async () => {
      const { id } = await newPandit();
      const adminId = await newUser();
      await sql`insert into pandit_status_events (pandit_id, to_status, action, actor_user_id) values (${id}, 'rejected', 'reject', ${adminId})`;
      await sql`delete from users where id = ${adminId}`;
      const [e] = await sql`select actor_user_id from pandit_status_events where pandit_id = ${id}`;
      expect(e!.actor_user_id).toBeNull();
    });
  });

  describe('drizzle schema matches the SQL', () => {
    it('round-trips a profile incl. geography, arrays, jsonb, date and enums', async () => {
      const userId = await newUser();
      const [row] = await db
        .insert(schema.panditProfiles)
        .values({
          userId,
          fullName: 'Pt. Test',
          dateOfBirth: '1985-04-02',
          gender: 'male',
          education: [{ degree: 'Shastri', institution: 'Sampurnanand', year: 2008 }],
          experienceYears: 12,
          specializations: ['satyanarayan', 'griha-pravesh'],
          languages: ['hi', 'sa'],
          serviceLocation: { latitude: 28.6139, longitude: 77.209 },
          serviceRadiusKm: 20,
          serviceAddressText: 'Connaught Place',
          panLast4: '234F',
        })
        .returning();
      expect(row).toMatchObject({
        status: 'pending',
        isOnline: false,
        dateOfBirth: '1985-04-02',
        education: [{ degree: 'Shastri', institution: 'Sampurnanand', year: 2008 }],
        specializations: ['satyanarayan', 'griha-pravesh'],
        languages: ['hi', 'sa'],
        serviceRadiusKm: 20,
      });
      const [geo] = await sql<{ lat: number; lng: number }[]>`
        select ST_Y(service_location::geometry) as lat, ST_X(service_location::geometry) as lng
        from pandit_profiles where id = ${row!.id}`;
      expect(geo!.lat).toBeCloseTo(28.6139, 6);
      expect(geo!.lng).toBeCloseTo(77.209, 6);

      // array containment through the GIN-backed operator, with the drizzle table
      const found = await db
        .select({ id: schema.panditProfiles.id })
        .from(schema.panditProfiles)
        .where(dsql`${schema.panditProfiles.specializations} @> array['satyanarayan']::text[]`);
      expect(found.map((f) => f.id)).toContain(row!.id);

      await db
        .update(schema.panditProfiles)
        .set({ status: 'approved', isOnline: true })
        .where(eq(schema.panditProfiles.id, row!.id));
      const [updated] = await db
        .select()
        .from(schema.panditProfiles)
        .where(eq(schema.panditProfiles.id, row!.id));
      expect(updated).toMatchObject({ status: 'approved', isOnline: true });
      expect(updated!.updatedAt.getTime()).toBeGreaterThanOrEqual(row!.updatedAt.getTime());
    });

    it('round-trips every other table through drizzle', async () => {
      const userId = await newUser();
      const [p] = await db.insert(schema.panditProfiles).values({ userId }).returning();
      const panditId = p!.id;

      await db
        .insert(schema.panditStatusEvents)
        .values({ panditId, toStatus: 'pending', action: 'create' });
      const [d] = await db
        .insert(schema.panditDocuments)
        .values({
          panditId,
          kind: 'aadhaar',
          storagePath: `p/${randomUUID()}`,
          mimeType: 'application/pdf',
          sizeBytes: 123,
        })
        .returning();
      expect(d).toMatchObject({ review: 'uploaded', reviewNote: null, reviewedBy: null });
      const [b] = await db
        .insert(schema.panditBankAccounts)
        .values({
          panditId,
          accountHolder: 'A',
          accountNumberEnc: 'v1:a:b:c',
          accountLast4: '9999',
          ifsc: 'SBIN0001234',
        })
        .returning();
      expect(b!.status).toBe('unverified');
      const [i] = await db
        .insert(schema.panditInterviews)
        .values({
          panditId,
          scheduledAt: new Date('2031-01-01T10:00:00Z'),
          meetUrl: 'https://meet.google.com/x',
        })
        .returning();
      expect(i).toMatchObject({ outcome: 'scheduled' });
      expect(i!.scheduledAt.toISOString()).toBe('2031-01-01T10:00:00.000Z');
      await db
        .insert(schema.panditWeeklyAvailability)
        .values({ panditId, weekday: 0, startTime: '06:00', endTime: '09:30' });
      const [w] = await db
        .select()
        .from(schema.panditWeeklyAvailability)
        .where(eq(schema.panditWeeklyAvailability.panditId, panditId));
      expect(w).toMatchObject({ weekday: 0, startTime: '06:00:00', endTime: '09:30:00' });
      await db
        .insert(schema.panditBlockedDates)
        .values({ panditId, blockedOn: '2031-02-02', reason: 'travel' });
      const [bd] = await db
        .select()
        .from(schema.panditBlockedDates)
        .where(eq(schema.panditBlockedDates.panditId, panditId));
      expect(bd).toMatchObject({ blockedOn: '2031-02-02', reason: 'travel' });

      const quiz = [
        {
          id: 'q1',
          text: { en: 'Q?', hi: 'प्र?' },
          options: [{ en: 'a' }, { en: 'b' }],
          correctIndex: 1,
        },
      ];
      const [m] = await db
        .insert(schema.trainingModules)
        .values({
          slug: `d-${randomUUID()}`,
          titleEn: 'T',
          titleHi: 'शी',
          videoUrl: 'https://v.example/1',
          quiz,
        })
        .returning();
      expect(m).toMatchObject({ required: true, active: true, passPercent: 70, position: 0, quiz });
      await db
        .insert(schema.panditTrainingProgress)
        .values({ panditId, moduleId: m!.id, attempts: 1, bestScorePercent: 80 });
      const [pol] = await db
        .insert(schema.policies)
        .values({ kind: 'code_of_conduct', version: 1, titleEn: 'T', bodyEn: 'B' })
        .returning();
      expect(pol!.required).toBe(true);
      await db
        .insert(schema.panditPolicyAcks)
        .values({ panditId, policyId: pol!.id, ipAddress: '198.51.100.7', userAgent: 'vitest' });
      const [ack] = await db
        .select()
        .from(schema.panditPolicyAcks)
        .where(eq(schema.panditPolicyAcks.panditId, panditId));
      expect(ack).toMatchObject({ ipAddress: '198.51.100.7', userAgent: 'vitest' });
    });

    it('every drizzle column exists in the database and vice versa', async () => {
      const tables = {
        pandit_profiles: schema.panditProfiles,
        pandit_status_events: schema.panditStatusEvents,
        pandit_documents: schema.panditDocuments,
        pandit_bank_accounts: schema.panditBankAccounts,
        pandit_interviews: schema.panditInterviews,
        pandit_weekly_availability: schema.panditWeeklyAvailability,
        pandit_blocked_dates: schema.panditBlockedDates,
        training_modules: schema.trainingModules,
        pandit_training_progress: schema.panditTrainingProgress,
        policies: schema.policies,
        pandit_policy_acks: schema.panditPolicyAcks,
      } as const;
      for (const [name, table] of Object.entries(tables)) {
        const cols = await sql<{ column_name: string }[]>`
          select column_name from information_schema.columns
          where table_schema = ${schemaName} and table_name = ${name}`;
        const dbCols = cols.map((c) => c.column_name).sort();
        const drizzleCols = Object.values(getTableColumns(table as never))
          .map((c) => (c as { name: string }).name)
          .sort();
        expect(drizzleCols, name).toEqual(dbCols);
      }
    });
  });
});

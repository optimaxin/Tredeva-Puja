import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { PhoneVerificationService } from '../src/modules/auth/phone-verification.service.js';
import { DrizzleUsersRepository } from '../src/modules/users/drizzle/drizzle-users.repository.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS. Builds a
 * throwaway schema from 0001_identity.sql (the state before this feature), inserts legacy rows,
 * applies 0004_phone_verified.sql (nothing is ever applied to `public`), checks the backfill and
 * idempotency, then exercises the real Drizzle repository. The schema is dropped afterwards.
 */
const url = process.env.TEST_DATABASE_URL;
const migrationsDir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (name: string) => readFileSync(resolve(migrationsDir, name), 'utf8');

describe.skipIf(!url)('users.phone_verified_at (real Postgres)', { timeout: 60_000 }, () => {
  const schemaName = `pv_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let users: DrizzleUsersRepository;
  let phone: PhoneVerificationService;
  const legacy = { withPhone: randomUUID(), withoutPhone: randomUUID() };
  const legacyCreatedAt = '2025-03-04T05:06:07.123456Z';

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
    // Legacy rows exactly as they exist before the migration: no phone_verified_at column yet.
    await sql`insert into users (id, firebase_uid, phone_enc, phone_hash, created_at)
              values (${legacy.withPhone}, 'legacy-phone', 'v1:a:b:c', 'hash', ${legacyCreatedAt})`;
    await sql`insert into users (id, firebase_uid, email_enc, created_at)
              values (${legacy.withoutPhone}, 'legacy-nophone', 'v1:a:b:c', ${legacyCreatedAt})`;
    await sql.unsafe(read('0004_phone_verified.sql'));
    // The users columns from 0007_hiring.sql (the full migration also needs 0005/0006): the repository reads them.
    await sql.unsafe(
      'alter table users add column if not exists must_change_password boolean not null default false, add column if not exists password_baseline_at timestamptz',
    );

    const db = { client: drizzle(sql, { schema }) } as unknown as DbService;
    users = new DrizzleUsersRepository(db);
    phone = new PhoneVerificationService(users);
  });

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  const stamp = async (id: string) =>
    (
      await sql<{ ts: string | null }[]>`
      select to_char(phone_verified_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ts
      from users where id = ${id}`
    )[0]!.ts;

  describe('migration 0004', () => {
    it('adds a nullable timestamptz column', async () => {
      const [col] = await sql<{ data_type: string; is_nullable: string }[]>`
        select data_type, is_nullable from information_schema.columns
        where table_schema = ${schemaName} and table_name = 'users' and column_name = 'phone_verified_at'`;
      expect(col).toEqual({ data_type: 'timestamp with time zone', is_nullable: 'YES' });
    });

    it('backfills phone_verified_at = created_at only for rows that have a stored phone', async () => {
      expect(await stamp(legacy.withPhone)).toBe(legacyCreatedAt);
      expect(await stamp(legacy.withoutPhone)).toBeNull();
    });

    it('is idempotent and never rewrites an existing value', async () => {
      const newer = '2026-06-07T08:09:10.000000Z';
      await sql`update users set phone_verified_at = ${newer} where id = ${legacy.withPhone}`;
      await expect(sql.unsafe(read('0004_phone_verified.sql'))).resolves.toBeDefined();
      expect(await stamp(legacy.withPhone)).toBe(newer);
      expect(await stamp(legacy.withoutPhone)).toBeNull();
      await sql`update users set phone_verified_at = ${legacyCreatedAt} where id = ${legacy.withPhone}`;
    });
  });

  describe('repository', () => {
    const fresh = async (extra: { phoneVerified?: boolean } = {}) =>
      (
        await users.upsertFromSession({
          firebaseUid: `fb-${randomUUID()}`,
          displayName: null,
          ...extra,
        })
      ).user;

    it('a new user is unverified; findAuthUser reports phoneVerified from the database', async () => {
      const u = await fresh();
      expect(u.phoneVerifiedAt).toBeNull();
      expect((await users.findAuthUser(u.firebaseUid))?.phoneVerified).toBe(false);
      expect(await phone.isVerified(u.id)).toBe(false);
      await expect(phone.assertVerified(u.id)).rejects.toMatchObject({ status: 403 });
    });

    it('upsert with phoneVerified creates a verified user', async () => {
      const u = await fresh({ phoneVerified: true });
      expect(u.phoneVerifiedAt).toBeInstanceOf(Date);
      expect((await users.findAuthUser(u.firebaseUid))?.phoneVerified).toBe(true);
      expect(await phone.isVerified(u.id)).toBe(true);
      await expect(phone.assertVerified(u.id)).resolves.toBeUndefined();
    });

    it('upsert sets it only if null: keeps the earliest and never clears on a later plain session', async () => {
      const first = await fresh();
      const verified = (
        await users.upsertFromSession({
          firebaseUid: first.firebaseUid,
          displayName: null,
          phoneEnc: 'v1:a:b:c',
          phoneHash: 'h',
          phoneVerified: true,
        })
      ).user;
      expect(verified.phoneVerifiedAt).toBeInstanceOf(Date);
      await sql`select pg_sleep(0.02)`;
      const again = (
        await users.upsertFromSession({
          firebaseUid: first.firebaseUid,
          displayName: null,
          phoneEnc: 'v1:a:b:c',
          phoneHash: 'h',
          phoneVerified: true,
        })
      ).user;
      expect(again.phoneVerifiedAt).toEqual(verified.phoneVerifiedAt);
      const plain = (
        await users.upsertFromSession({ firebaseUid: first.firebaseUid, displayName: null })
      ).user;
      expect(plain.phoneVerifiedAt).toEqual(verified.phoneVerifiedAt);
    });

    it('markPhoneVerified stores the phone, sets-if-null and keeps the earliest', async () => {
      const u = await fresh();
      const one = await users.markPhoneVerified(u.id, { phoneEnc: 'v1:p:1:1', phoneHash: 'h1' });
      expect(one).toMatchObject({ phoneEnc: 'v1:p:1:1', phoneHash: 'h1' });
      expect(one?.phoneVerifiedAt).toBeInstanceOf(Date);
      await sql`select pg_sleep(0.02)`;
      const two = await users.markPhoneVerified(u.id, { phoneEnc: 'v1:p:2:2', phoneHash: 'h2' });
      expect(two).toMatchObject({ phoneEnc: 'v1:p:2:2', phoneHash: 'h2' });
      expect(two?.phoneVerifiedAt).toEqual(one?.phoneVerifiedAt);
    });

    it('markPhoneVerified keeps the earliest under concurrency', async () => {
      const u = await fresh();
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          users.markPhoneVerified(u.id, { phoneEnc: `v1:p:${i}:x`, phoneHash: `h${i}` }),
        ),
      );
      expect(new Set(results.map((r) => r?.phoneVerifiedAt?.getTime())).size).toBe(1);
    });

    it('markPhoneVerified returns null for an unknown user', async () => {
      expect(
        await users.markPhoneVerified(randomUUID(), { phoneEnc: 'v1:a:b:c', phoneHash: 'h' }),
      ).toBeNull();
    });

    it('update() (PATCH /me) never touches phone_verified_at', async () => {
      const u = await fresh({ phoneVerified: true });
      const before = await stamp(u.id);
      const after = await users.update(u.id, { displayName: 'Renamed', locale: 'hi' });
      expect(after?.displayName).toBe('Renamed');
      expect(await stamp(u.id)).toBe(before);
    });
  });
});

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { AddressesService } from '../src/modules/users/addresses.service.js';
import { createAddressSchema } from '../src/modules/users/dto/schemas.js';
import { DrizzleAddressesRepository } from '../src/modules/users/drizzle/drizzle-addresses.repository.js';
import { DrizzleAuditRepository } from '../src/modules/users/drizzle/drizzle-audit.repository.js';
import { DrizzleFamilyMembersRepository } from '../src/modules/users/drizzle/drizzle-family-members.repository.js';
import { DrizzleUsersRepository } from '../src/modules/users/drizzle/drizzle-users.repository.js';
import { FamilyMembersService } from '../src/modules/users/family-members.service.js';
import { createFamilyMemberSchema } from '../src/modules/users/dto/schemas.js';
import { createTestCrypto } from '../src/modules/users/testing/test-crypto.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS
 * available (e.g. `postgis/postgis` in Docker). It creates a throwaway schema, applies
 * infra/supabase/migrations/0001_identity.sql and 0004_phone_verified.sql into it, exercises the REAL Drizzle repositories,
 * and drops the schema afterwards. Never point it at a database you care about.
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres npm run test:e2e
 */
const url = process.env.TEST_DATABASE_URL;

// Generous timeout: against a remote database the concurrency tests take ~10 s.
describe.skipIf(!url)('Identity persistence (real Postgres)', { timeout: 60_000 }, () => {
  const schemaName = `it_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let users: DrizzleUsersRepository;
  let addresses: AddressesService;
  let family: FamilyMembersService;
  let audit: DrizzleAuditRepository;

  beforeAll(async () => {
    admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
    await admin.unsafe('create extension if not exists postgis');
    await admin.unsafe('create extension if not exists pgcrypto');
    await admin.unsafe(`create schema ${schemaName}`);
    // `extensions` (Supabase) and `public` (plain PostGIS) stay on the path so `geography` resolves.
    sql = postgres(url as string, {
      max: 10,
      prepare: false,
      onnotice: () => undefined,
      connection: { search_path: `${schemaName},extensions,public` },
    });
    const migration = readFileSync(
      resolve(import.meta.dirname, '../../infra/supabase/migrations/0001_identity.sql'),
      'utf8',
    );
    await sql.unsafe(migration);
    await sql.unsafe(
      readFileSync(
        resolve(import.meta.dirname, '../../infra/supabase/migrations/0004_phone_verified.sql'),
        'utf8',
      ),
    );
    // The users columns from 0007_hiring.sql (the full migration also needs 0005/0006): the repository reads them.
    await sql.unsafe(
      'alter table users add column if not exists must_change_password boolean not null default false, add column if not exists password_baseline_at timestamptz',
    );

    // The repositories only need `.client`.
    const db = { client: drizzle(sql, { schema }) } as unknown as DbService;
    users = new DrizzleUsersRepository(db);
    const crypto = createTestCrypto();
    addresses = new AddressesService(new DrizzleAddressesRepository(db), crypto);
    family = new FamilyMembersService(new DrizzleFamilyMembersRepository(db));
    audit = new DrizzleAuditRepository(db);
  });

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  const newUser = async (uid = `fb-${randomUUID()}`) =>
    (await users.upsertFromSession({ firebaseUid: uid, displayName: null })).user;

  const address = (over: Record<string, unknown> = {}) =>
    createAddressSchema.parse({
      label: 'Home',
      line1: '12 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      ...over,
    });

  describe('migration', () => {
    it('is idempotent (re-applying changes nothing and does not fail)', async () => {
      const migration = readFileSync(
        resolve(import.meta.dirname, '../../infra/supabase/migrations/0001_identity.sql'),
        'utf8',
      );
      await expect(sql.unsafe(migration)).resolves.toBeDefined();
    });

    it('enables RLS on every identity table with no policies (deny-all)', async () => {
      const rls = await sql<{ relname: string; relrowsecurity: boolean }[]>`
        select c.relname, c.relrowsecurity from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schemaName} and c.relkind = 'r'`;
      expect(rls.map((r) => r.relname).sort()).toEqual([
        'addresses',
        'admin_audit_log',
        'family_members',
        'user_roles',
        'users',
      ]);
      expect(rls.every((r) => r.relrowsecurity)).toBe(true);
      const policies = await sql`select 1 from pg_policies where schemaname = ${schemaName}`;
      expect(policies).toHaveLength(0);
    });

    it('creates the GiST index on addresses.location and the one-default partial unique index', async () => {
      const idx = await sql<{ indexname: string; indexdef: string }[]>`
        select indexname, indexdef from pg_indexes where schemaname = ${schemaName}`;
      expect(idx.find((i) => i.indexname === 'addresses_location_gist_idx')?.indexdef).toMatch(
        /USING gist/i,
      );
      expect(
        idx.find((i) => i.indexname === 'addresses_one_default_per_user_idx')?.indexdef,
      ).toMatch(/UNIQUE.*WHERE/i);
    });

    it('rejects values outside the check constraints', async () => {
      const u = await newUser();
      await expect(sql`update users set locale = 'fr' where id = ${u.id}`).rejects.toThrow();
      await expect(
        sql`insert into user_roles (user_id, role) values (${u.id}, 'wizard')`,
      ).rejects.toThrow();
      await expect(
        sql`insert into addresses (user_id, label, line1_enc, city, state, pincode, latitude, longitude)
            values (${u.id}, 'x', 'e', 'c', 's', '411001', 10, null)`,
      ).rejects.toThrow();
      await expect(
        sql`insert into family_members (user_id, name, relation) values (${u.id}, 'x', 'cousin')`,
      ).rejects.toThrow();
    });

    it('keeps updated_at current via the trigger', async () => {
      const u = await newUser();
      await sql`select pg_sleep(0.01)`;
      await users.update(u.id, { displayName: 'Changed' });
      const [row] = await sql<{ moved: boolean }[]>`
        select updated_at > created_at as moved from users where id = ${u.id}`;
      expect(row?.moved).toBe(true);
    });
  });

  describe('users', () => {
    it('creates user + customer role once and is idempotent under concurrency', async () => {
      const uid = `fb-${randomUUID()}`;
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          users.upsertFromSession({ firebaseUid: uid, displayName: 'Asha', emailEnc: 'v1:a:b:c' }),
        ),
      );
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.user.id)).size).toBe(1);
      const id = results[0]!.user.id;
      expect(await users.getRoles(id)).toEqual(['customer']);
      expect(await users.findAuthUser(uid)).toEqual({
        id,
        firebaseUid: uid,
        roles: ['customer'],
        permissions: [],
        phoneVerified: false,
        mustChangePassword: false,
      });
      expect(await users.findAuthUser('nobody')).toBeNull();
    });

    it('refreshes provided token fields only', async () => {
      const uid = `fb-${randomUUID()}`;
      await users.upsertFromSession({
        firebaseUid: uid,
        displayName: 'First',
        emailEnc: 'v1:e:1:1',
      });
      const { user, created } = await users.upsertFromSession({
        firebaseUid: uid,
        displayName: 'Ignored',
        photoUrl: 'https://x/y.png',
      });
      expect(created).toBe(false);
      expect(user).toMatchObject({
        displayName: 'First',
        emailEnc: 'v1:e:1:1',
        photoUrl: 'https://x/y.png',
      });
    });

    it('grants and revokes roles idempotently', async () => {
      const actor = await newUser();
      const target = await newUser();
      expect(await users.grantRole(target.id, 'pandit', actor.id)).toBe(true);
      expect(await users.grantRole(target.id, 'pandit', actor.id)).toBe(false);
      expect(await users.getRoles(target.id)).toEqual(['customer', 'pandit']);
      expect((await users.getRolesForUsers([target.id, actor.id])).get(target.id)).toEqual([
        'customer',
        'pandit',
      ]);
      expect(await users.revokeRole(target.id, 'pandit')).toBe(true);
      expect(await users.revokeRole(target.id, 'pandit')).toBe(false);
    });

    it('paginates by (created_at desc, id desc) with microsecond cursors and filters by role', async () => {
      // Rows inserted in one statement share a transaction timestamp: the id tiebreaker matters.
      const ids = await sql<{ id: string }[]>`
        insert into users (firebase_uid)
        select 'page-' || g from generate_series(1, 7) g returning id`;
      const seen: string[] = [];
      let after: { ts: string; id: string } | undefined;
      for (let guard = 0; guard < 50; guard++) {
        const rows = await users.list({ after, limit: 3 });
        const mine = rows.filter((r) => ids.some((i) => i.id === r.user.id));
        seen.push(...mine.map((r) => r.user.id));
        const last = rows.at(-1);
        if (rows.length < 3 || !last) break;
        after = { ts: last.cursorTs, id: last.user.id };
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.sort()).toEqual(ids.map((i) => i.id).sort());

      const pandit = await newUser();
      await users.grantRole(pandit.id, 'pandit', pandit.id);
      const filtered = await users.list({ limit: 100, role: 'pandit' });
      expect(filtered.map((r) => r.user.id)).toEqual([pandit.id]);
    });

    describe('changeRoleAudited (role change + audit row in one transaction)', () => {
      const audit = (targetId: string, over: Record<string, unknown> = {}) => ({
        action: 'user.role.grant',
        targetType: 'user',
        targetId,
        requestId: 'req-atomic',
        ip: '203.0.113.9',
        snapshot: ({ before, after }: { before: string[]; after: string[] }) => ({
          before: { roles: before, email: 'secret@example.com' },
          after: { roles: after },
        }),
        ...over,
      });
      const auditRows = (targetId: string) =>
        sql<{ action: string; before: { roles: string[]; email: string }; actor: string | null }[]>`
          select action, before, actor_user_id as actor from admin_audit_log
          where target_type = 'user' and target_id = ${targetId}`;

      it('grant commits the role and exactly one redacted audit row', async () => {
        const actor = await newUser();
        const target = await newUser();
        const result = await users.changeRoleAudited({
          targetId: target.id,
          role: 'pandit',
          change: 'grant',
          actorId: actor.id,
          audit: audit(target.id),
        });
        expect(result).toEqual({ before: ['customer'], roles: ['customer', 'pandit'] });
        expect(await users.getRoles(target.id)).toEqual(['customer', 'pandit']);
        const rows = await auditRows(target.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ action: 'user.role.grant', actor: actor.id });
        expect(rows[0]?.before.roles).toEqual(['customer']);
        expect(rows[0]?.before.email).toBe('[REDACTED]');
      });

      it('revoke commits and writes one row; no-ops still write one row each', async () => {
        const actor = await newUser();
        const target = await newUser();
        await users.grantRole(target.id, 'pandit', actor.id);
        const revoke = (role: 'pandit' | 'temple_admin') =>
          users.changeRoleAudited({
            targetId: target.id,
            role,
            change: 'revoke',
            actorId: actor.id,
            audit: audit(target.id, { action: 'user.role.revoke' }),
          });
        expect(await revoke('pandit')).toEqual({
          before: ['customer', 'pandit'],
          roles: ['customer'],
        });
        expect(await revoke('pandit')).toEqual({ before: ['customer'], roles: ['customer'] });
        expect(await revoke('temple_admin')).toEqual({ before: ['customer'], roles: ['customer'] });
        expect(await auditRows(target.id)).toHaveLength(3);
      });

      it('rolls the GRANT back when the audit insert fails (not-null violation)', async () => {
        const actor = await newUser();
        const target = await newUser();
        await expect(
          users.changeRoleAudited({
            targetId: target.id,
            role: 'pandit',
            change: 'grant',
            actorId: actor.id,
            // Violates admin_audit_log.action NOT NULL, after the user_roles insert already ran.
            audit: audit(target.id, { action: null }),
          }),
        ).rejects.toThrow();
        expect(await users.getRoles(target.id)).toEqual(['customer']);
        const [granted] = await sql<{ n: number }[]>`
          select count(*)::int as n from user_roles where user_id = ${target.id} and role = 'pandit'`;
        expect(granted?.n).toBe(0);
        expect(await auditRows(target.id)).toHaveLength(0);
      });

      it('rolls the REVOKE back when the audit insert fails (actor FK violation)', async () => {
        const target = await newUser();
        await users.grantRole(target.id, 'pandit', target.id);
        await expect(
          users.changeRoleAudited({
            targetId: target.id,
            role: 'pandit',
            change: 'revoke',
            actorId: randomUUID(), // no such user: admin_audit_log.actor_user_id FK fails
            audit: audit(target.id, { action: 'user.role.revoke' }),
          }),
        ).rejects.toThrow();
        expect(await users.getRoles(target.id)).toEqual(['customer', 'pandit']);
        expect(await auditRows(target.id)).toHaveLength(0);
      });

      it('returns null and writes nothing for an unknown target', async () => {
        const actor = await newUser();
        const missing = randomUUID();
        expect(
          await users.changeRoleAudited({
            targetId: missing,
            role: 'pandit',
            change: 'grant',
            actorId: actor.id,
            audit: audit(missing),
          }),
        ).toBeNull();
        expect(await auditRows(missing)).toHaveLength(0);
      });

      it('serialises concurrent grants on the target row: one real change, one audit row per call', async () => {
        const actor = await newUser();
        const target = await newUser();
        const results = await Promise.all(
          Array.from({ length: 5 }, () =>
            users.changeRoleAudited({
              targetId: target.id,
              role: 'temple_admin',
              change: 'grant',
              actorId: actor.id,
              audit: audit(target.id),
            }),
          ),
        );
        expect(results.filter((r) => !r?.before.includes('temple_admin'))).toHaveLength(1);
        expect(await users.getRoles(target.id)).toEqual(['customer', 'temple_admin']);
        expect(await auditRows(target.id)).toHaveLength(5);
      });
    });
  });

  describe('addresses', () => {
    it('stores encrypted lines and a PostGIS point built from latitude/longitude', async () => {
      const u = await newUser();
      const created = await addresses.create(
        u.id,
        address({ line2: 'Flat 4', latitude: 18.52, longitude: 73.85 }),
      );
      expect(created).toMatchObject({ line1: '12 MG Road', isDefault: true, latitude: 18.52 });
      const [row] = await sql<{ line1_enc: string; wkt: string | null }[]>`
        select line1_enc, st_astext(location::geometry) as wkt from addresses where id = ${created.id}`;
      expect(row?.line1_enc).toMatch(/^v1:/);
      expect(row?.line1_enc).not.toContain('MG Road');
      expect(row?.wkt).toBe('POINT(73.85 18.52)');

      await addresses.update(u.id, created.id, { latitude: null, longitude: null });
      const [cleared] = await sql<{ location: unknown }[]>`
        select location from addresses where id = ${created.id}`;
      expect(cleared?.location).toBeNull();
    });

    it('switches the default in one transaction and the DB refuses two defaults', async () => {
      const u = await newUser();
      const a = await addresses.create(u.id, address());
      const b = await addresses.create(u.id, address({ label: 'Office' }));
      await addresses.update(u.id, b.id, { isDefault: true });
      const { items } = await addresses.list(u.id);
      expect(items.map((x) => [x.id, x.isDefault])).toEqual([
        [a.id, false],
        [b.id, true],
      ]);
      await expect(sql`update addresses set is_default = true where id = ${a.id}`).rejects.toThrow(
        /addresses_one_default_per_user_idx|duplicate key/,
      );
    });

    it('promotes the oldest remaining address when the default is deleted', async () => {
      const u = await newUser();
      const a = await addresses.create(u.id, address({ label: 'A' }));
      await addresses.create(u.id, address({ label: 'B' }));
      const c = await addresses.create(u.id, address({ label: 'C', isDefault: true }));
      await addresses.remove(u.id, c.id);
      expect((await addresses.list(u.id)).items.map((x) => [x.label, x.isDefault])).toEqual([
        ['A', true],
        ['B', false],
      ]);
      expect(a.label).toBe('A');
    });

    it("never touches or reveals another user's address (404)", async () => {
      const alice = await newUser();
      const bob = await newUser();
      const a = await addresses.create(alice.id, address());
      await expect(addresses.update(bob.id, a.id, { label: 'x' })).rejects.toMatchObject({
        status: 404,
      });
      await expect(addresses.remove(bob.id, a.id)).rejects.toMatchObject({ status: 404 });
      expect((await addresses.list(alice.id)).items).toHaveLength(1);
    });

    it('cannot exceed 20 addresses even under concurrent creates (row lock)', async () => {
      const u = await newUser();
      const results = await Promise.allSettled(
        Array.from({ length: 25 }, (_, i) => addresses.create(u.id, address({ label: `L${i}` }))),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
      const [count] = await sql<{ n: number; defaults: number }[]>`
        select count(*)::int as n, count(*) filter (where is_default)::int as defaults
        from addresses where user_id = ${u.id}`;
      expect(count).toEqual({ n: 20, defaults: 1 });
    });

    it('cascades when the user is deleted', async () => {
      const u = await newUser();
      await addresses.create(u.id, address());
      await sql`delete from users where id = ${u.id}`;
      const [row] = await sql<{ n: number }[]>`
        select count(*)::int as n from addresses where user_id = ${u.id}`;
      expect(row?.n).toBe(0);
    });
  });

  describe('family members and audit log', () => {
    const member = (name: string) =>
      createFamilyMemberSchema.parse({ name, relation: 'son', dateOfBirth: '2010-01-31' });

    it('enforces ownership and the 30 member limit under concurrency', async () => {
      const alice = await newUser();
      const bob = await newUser();
      const results = await Promise.allSettled(
        Array.from({ length: 33 }, (_, i) => family.create(alice.id, member(`M${i}`))),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(30);
      const first = (await family.list(alice.id)).items[0]!;
      expect(first.dateOfBirth).toBe('2010-01-31');
      await expect(family.update(bob.id, first.id, { name: 'x' })).rejects.toMatchObject({
        status: 404,
      });
      await expect(family.remove(bob.id, first.id)).rejects.toMatchObject({ status: 404 });
      await family.remove(alice.id, first.id);
      expect((await family.list(alice.id)).items).toHaveLength(29);
    });

    it('writes audit rows with jsonb before/after and survives actor deletion', async () => {
      const actor = await newUser();
      await audit.insert({
        actorUserId: actor.id,
        action: 'user.role.grant',
        targetType: 'user',
        targetId: actor.id,
        before: { roles: ['customer'] },
        after: { roles: ['customer', 'pandit'] },
        requestId: 'req-1',
        ip: '203.0.113.9',
      });
      const [row] = await sql<{ after: { roles: string[] }; ip: string }[]>`
        select after, ip from admin_audit_log where actor_user_id = ${actor.id}`;
      expect(row?.after.roles).toEqual(['customer', 'pandit']);
      expect(row?.ip).toBe('203.0.113.9');
      await sql`delete from users where id = ${actor.id}`;
      const rows = await sql`select 1 from admin_audit_log where request_id = 'req-1'`;
      expect(rows.length).toBeGreaterThan(0);
    });
  });
});

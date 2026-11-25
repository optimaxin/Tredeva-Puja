import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { PERMISSIONS } from '../src/db/schema/permissions.js';
import { DrizzleTrainingRepository } from '../src/modules/pandits/drizzle/drizzle-training.repository.js';
import type { TxAudit } from '../src/modules/pandits/repositories/records.js';
import { DrizzleStaffRepository } from '../src/modules/staff/drizzle/drizzle-staff.repository.js';
import type { StaffChangeAudit } from '../src/modules/staff/repositories/staff.repository.js';
import { DrizzleUsersRepository } from '../src/modules/users/drizzle/drizzle-users.repository.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS. Builds a
 * throwaway schema from 0001 + 0005 (its Storage bucket block is cut out: it writes to the shared
 * `storage` schema) + 0006, exercises the real Drizzle staff / users / training repositories, then
 * drops the schema. Nothing is ever written to `public`.
 */
const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (n: string) => readFileSync(resolve(dir, n), 'utf8');
const full0005 = read('0005_pandits.sql');
const marker = full0005.indexOf('-- Private Storage bucket for KYC documents');
const migration0005 = full0005.slice(0, full0005.lastIndexOf('-- ----', marker));
const migration0006 = read('0006_staff.sql');

describe.skipIf(!url)(
  'staff, permissions and admin content (real Postgres)',
  { timeout: 90_000 },
  () => {
    const schemaName = `st_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    let admin: Sql;
    let sql: Sql;
    let staff: DrizzleStaffRepository;
    let users: DrizzleUsersRepository;
    let training: DrizzleTrainingRepository;

    const newUser = async (roles: string[] = ['customer'], email?: string) => {
      const uid = `fb-${randomUUID()}`;
      const [u] = await sql<{ id: string }[]>`
      insert into users (firebase_uid, email_hash) values (${uid}, ${email ?? null}) returning id`;
      for (const role of roles)
        await sql`insert into user_roles (user_id, role) values (${u!.id}, ${role})`;
      return { id: u!.id, uid };
    };
    const roles = async (id: string) =>
      (
        await sql<
          { role: string }[]
        >`select role from user_roles where user_id = ${id} order by role`
      ).map((r) => r.role);
    const perms = async (id: string) =>
      (
        await sql<
          { permission: string }[]
        >`select permission from staff_permissions where user_id = ${id} order by permission`
      ).map((r) => r.permission);
    const audits = async (action: string, targetId: string) =>
      sql<{ actor_user_id: string; before: unknown; after: unknown; request_id: string }[]>`
      select actor_user_id, before, after, request_id from admin_audit_log
       where action = ${action} and target_id = ${targetId} order by created_at`;
    const staffAudit = (action: string, targetId: string): StaffChangeAudit => ({
      action,
      targetType: 'user',
      targetId,
      requestId: 'req-1',
      ip: '203.0.113.1',
      snapshot: ({ before, after }) => ({ before, after }),
    });
    const txAudit = (action: string, targetId: string): TxAudit => ({
      action,
      targetType: 'x',
      targetId,
      requestId: 'req-2',
      ip: '203.0.113.2',
      before: null,
      after: { note: 'ok' },
    });

    beforeAll(async () => {
      admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
      await admin.unsafe('create extension if not exists postgis');
      await admin.unsafe('create extension if not exists pgcrypto');
      await admin.unsafe(`create schema ${schemaName}`);
      sql = postgres(url as string, {
        max: 8,
        prepare: false,
        onnotice: () => undefined,
        connection: { search_path: `${schemaName},extensions,public` },
      });
      await sql.unsafe(read('0001_identity.sql'));
      await sql.unsafe(read('0004_phone_verified.sql'));
      await sql.unsafe(migration0005);
      // A role written before 0006 must survive the constraint swap.
      await sql.unsafe(
        `insert into users (id, firebase_uid) values ('00000000-0000-4000-8000-0000000000aa', 'legacy')`,
      );
      await sql.unsafe(
        `insert into user_roles (user_id, role) values ('00000000-0000-4000-8000-0000000000aa', 'pandit')`,
      );
      await sql.unsafe(migration0006);
      await sql.unsafe(read('0007_hiring.sql')); // the users columns the repositories read
      await sql.unsafe(read('0008_hiring_travel.sql')); // the pandit_profiles travel columns they map
      const db = { client: drizzle(sql, { schema }) } as unknown as DbService;
      staff = new DrizzleStaffRepository(db);
      users = new DrizzleUsersRepository(db);
      training = new DrizzleTrainingRepository(db);
    });

    afterAll(async () => {
      await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
      await sql?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });

    describe('migration 0006', () => {
      it('is idempotent', async () => {
        const count = async () =>
          (
            await sql<
              { n: number }[]
            >`select count(*)::int as n from pg_indexes where schemaname = ${schemaName}`
          )[0]!.n;
        const before = await count();
        await sql.unsafe(migration0006);
        expect(await count()).toBe(before);
      });

      it('keeps existing roles and widens the role check to staff only', async () => {
        expect(await roles('00000000-0000-4000-8000-0000000000aa')).toEqual(['pandit']);
        const u = await newUser();
        await sql`insert into user_roles (user_id, role) values (${u.id}, 'staff')`;
        await expect(
          sql`insert into user_roles (user_id, role) values (${u.id}, 'root')`,
        ).rejects.toThrow(/user_roles_role_check/);
      });

      it('staff_permissions: RLS on with no policies, check + primary key, cascade and set-null', async () => {
        const [t] = await sql<{ rls: boolean }[]>`
        select c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = ${schemaName} and c.relname = 'staff_permissions'`;
        expect(t?.rls).toBe(true);
        const [p] = await sql<{ n: number }[]>`
        select count(*)::int as n from pg_policies where schemaname = ${schemaName} and tablename = 'staff_permissions'`;
        expect(p?.n).toBe(0);

        const u = await newUser(['customer', 'staff']);
        const granter = await newUser();
        await sql`insert into staff_permissions (user_id, permission, granted_by) values (${u.id}, 'users.view', ${granter.id})`;
        await expect(
          sql`insert into staff_permissions (user_id, permission) values (${u.id}, 'users.view')`,
        ).rejects.toThrow(/staff_permissions_pkey/);
        await expect(
          sql`insert into staff_permissions (user_id, permission) values (${u.id}, 'god.mode')`,
        ).rejects.toThrow(/staff_permissions_permission_check/);
        await sql`delete from users where id = ${granter.id}`;
        const [row] = await sql<
          { granted_by: string | null }[]
        >`select granted_by from staff_permissions where user_id = ${u.id}`;
        expect(row?.granted_by).toBeNull();
        await sql`delete from users where id = ${u.id}`;
        expect(await perms(u.id)).toEqual([]);
      });

      it('the SQL permission list equals the code catalogue', async () => {
        const [c] = await sql<{ def: string }[]>`
        select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'staff_permissions_permission_check'`;
        for (const p of PERMISSIONS) expect(c?.def).toContain(`'${p}'`);
        expect((c?.def.match(/'[a-z.]+'/g) ?? []).length).toBe(PERMISSIONS.length);
      });
    });

    describe('DrizzleStaffRepository', () => {
      it('add: grants the role + permissions and writes the audit row in the same transaction', async () => {
        const actor = await newUser(['customer', 'admin']);
        const target = await newUser();
        const res = await staff.addAudited({
          targetId: target.id,
          permissions: ['pandits.view', 'users.view'],
          actorId: actor.id,
          audit: staffAudit('staff.add', target.id),
        });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.roles).toEqual(['customer', 'staff']);
        expect(res.staff.permissions).toEqual(['pandits.view', 'users.view']);
        expect(await roles(target.id)).toEqual(['customer', 'staff']);
        expect(await perms(target.id)).toEqual(['pandits.view', 'users.view']);
        const [row] = await audits('staff.add', target.id);
        expect(row).toMatchObject({
          actor_user_id: actor.id,
          request_id: 'req-1',
          before: { roles: ['customer'], permissions: [] },
          after: { roles: ['customer', 'staff'], permissions: ['pandits.view', 'users.view'] },
        });
      });

      it('add: refuses unknown users, existing staff and admins without writing anything', async () => {
        const actor = await newUser(['customer', 'admin']);
        const boss = await newUser(['customer', 'super_admin']);
        const already = await newUser();
        await staff.addAudited({
          targetId: already.id,
          permissions: [],
          actorId: actor.id,
          audit: staffAudit('staff.add', already.id),
        });

        const run = (targetId: string) =>
          staff.addAudited({
            targetId,
            permissions: ['users.view'],
            actorId: actor.id,
            audit: staffAudit('staff.add', targetId),
          });
        expect(await run(randomUUID())).toEqual({ ok: false, reason: 'user_not_found' });
        expect(await run(already.id)).toEqual({ ok: false, reason: 'already_staff' });
        expect(await run(boss.id)).toEqual({ ok: false, reason: 'already_admin' });
        expect(await roles(boss.id)).toEqual(['customer', 'super_admin']);
        expect(await perms(boss.id)).toEqual([]);
        expect(await audits('staff.add', boss.id)).toHaveLength(0);
      });

      it('add: two concurrent adds of the same person produce exactly one staff member', async () => {
        const actor = await newUser(['customer', 'admin']);
        const target = await newUser();
        const run = () =>
          staff.addAudited({
            targetId: target.id,
            permissions: ['users.view'],
            actorId: actor.id,
            audit: staffAudit('staff.add', target.id),
          });
        const results = await Promise.all([run(), run(), run()]);
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        expect(
          results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'already_staff'),
        ).toBe(true);
        expect(await audits('staff.add', target.id)).toHaveLength(1);
      });

      it('a failure inside the transaction (audit snapshot) rolls the whole change back', async () => {
        const actor = await newUser(['customer', 'admin']);
        const target = await newUser();
        const boom: StaffChangeAudit = {
          ...staffAudit('staff.add', target.id),
          snapshot: () => {
            throw new Error('boom');
          },
        };
        await expect(
          staff.addAudited({
            targetId: target.id,
            permissions: ['users.view'],
            actorId: actor.id,
            audit: boom,
          }),
        ).rejects.toThrow('boom');
        expect(await roles(target.id)).toEqual(['customer']);
        expect(await perms(target.id)).toEqual([]);
      });

      it('setPermissions: diffs the set (unchanged rows keep their timestamp) and audits before/after', async () => {
        const actor = await newUser(['customer', 'admin']);
        const target = await newUser();
        await staff.addAudited({
          targetId: target.id,
          permissions: ['pandits.view', 'users.view'],
          actorId: actor.id,
          audit: staffAudit('staff.add', target.id),
        });
        const [kept] = await sql<
          { created_at: Date }[]
        >`select created_at from staff_permissions where user_id = ${target.id} and permission = 'users.view'`;
        await new Promise((r) => setTimeout(r, 15));

        const res = await staff.setPermissionsAudited({
          targetId: target.id,
          permissions: ['users.view', 'training.manage'],
          actorId: actor.id,
          audit: staffAudit('staff.permissions.set', target.id),
        });
        expect(res.ok && res.staff.permissions).toEqual(['training.manage', 'users.view']);
        const [after] = await sql<
          { created_at: Date }[]
        >`select created_at from staff_permissions where user_id = ${target.id} and permission = 'users.view'`;
        expect(after?.created_at).toEqual(kept?.created_at);
        const [row] = await audits('staff.permissions.set', target.id);
        expect(row).toMatchObject({
          before: { permissions: ['pandits.view', 'users.view'] },
          after: { permissions: ['training.manage', 'users.view'] },
        });

        const cleared = await staff.setPermissionsAudited({
          targetId: target.id,
          permissions: [],
          actorId: actor.id,
          audit: staffAudit('staff.permissions.set', target.id),
        });
        expect(cleared.ok && cleared.staff.permissions).toEqual([]);
        expect(await perms(target.id)).toEqual([]);
        expect(await roles(target.id)).toContain('staff');
      });

      it('setPermissions / remove refuse a user who is not staff', async () => {
        const actor = await newUser(['customer', 'admin']);
        const plain = await newUser();
        expect(
          await staff.setPermissionsAudited({
            targetId: plain.id,
            permissions: [],
            actorId: actor.id,
            audit: staffAudit('x', plain.id),
          }),
        ).toEqual({ ok: false, reason: 'not_staff' });
        expect(
          await staff.removeAudited({
            targetId: plain.id,
            actorId: actor.id,
            audit: staffAudit('x', plain.id),
          }),
        ).toEqual({ ok: false, reason: 'not_staff' });
        expect(
          await staff.setPermissionsAudited({
            targetId: randomUUID(),
            permissions: [],
            actorId: actor.id,
            audit: staffAudit('x', plain.id),
          }),
        ).toEqual({ ok: false, reason: 'not_staff' });
      });

      it('remove: drops the role and every permission atomically', async () => {
        const actor = await newUser(['customer', 'admin']);
        const target = await newUser(['customer', 'pandit']);
        await staff.addAudited({
          targetId: target.id,
          permissions: ['users.view', 'training.manage'],
          actorId: actor.id,
          audit: staffAudit('staff.add', target.id),
        });
        const res = await staff.removeAudited({
          targetId: target.id,
          actorId: actor.id,
          audit: staffAudit('staff.remove', target.id),
        });
        expect(res).toEqual({ ok: true, roles: ['customer', 'pandit'] });
        expect(await perms(target.id)).toEqual([]);
        expect(await roles(target.id)).toEqual(['customer', 'pandit']);
        const [row] = await audits('staff.remove', target.id);
        expect(row?.before).toMatchObject({
          roles: ['customer', 'pandit', 'staff'],
          permissions: ['training.manage', 'users.view'],
        });
      });

      it('list: newest staff first, keyset-paginated by a microsecond cursor, with permissions', async () => {
        const actor = await newUser(['customer', 'admin']);
        const made: string[] = [];
        for (let i = 0; i < 5; i++) {
          const t = await newUser();
          made.push(t.id);
          await staff.addAudited({
            targetId: t.id,
            permissions: i % 2 ? ['users.view'] : [],
            actorId: actor.id,
            audit: staffAudit('staff.add', t.id),
          });
        }
        const seen: string[] = [];
        let after: { ts: string; id: string } | undefined;
        for (let page = 0; page < 20; page++) {
          const rows = await staff.list({ after, limit: 2 });
          if (rows.length === 0) break;
          for (const r of rows) seen.push(r.user.id);
          const last = rows[rows.length - 1]!;
          after = { ts: last.cursorTs, id: last.user.id };
        }
        const mine = seen.filter((id) => made.includes(id));
        expect(mine).toEqual([...made].reverse());
        expect(new Set(seen).size).toBe(seen.length);
        const found = await staff.find(made[1]!);
        expect(found?.permissions).toEqual(['users.view']);
        expect(await staff.find(randomUUID())).toBeNull();
      });
    });

    describe('DrizzleUsersRepository: effective permissions', () => {
      it('admin and super_admin hold every permission, staff only their ticked set, others none', async () => {
        const actor = await newUser(['customer', 'admin']);
        const adm = await newUser(['customer', 'admin']);
        const root = await newUser(['customer', 'super_admin']);
        const plain = await newUser();
        const member = await newUser();
        await staff.addAudited({
          targetId: member.id,
          permissions: ['pandits.view', 'pandits.review'],
          actorId: actor.id,
          audit: staffAudit('staff.add', member.id),
        });

        expect((await users.findAuthUser(adm.uid))?.permissions).toEqual([...PERMISSIONS]);
        expect((await users.findAuthUser(root.uid))?.permissions).toEqual([...PERMISSIONS]);
        expect((await users.findAuthUser(plain.uid))?.permissions).toEqual([]);
        const m = await users.findAuthUser(member.uid);
        expect(m?.roles).toEqual(['customer', 'staff']);
        expect(m?.permissions).toEqual(['pandits.view', 'pandits.review']);
      });

      it('a stale permission row never counts once the user is no longer staff', async () => {
        const ghost = await newUser();
        await sql`insert into staff_permissions (user_id, permission) values (${ghost.id}, 'pandits.approve')`;
        expect((await users.findAuthUser(ghost.uid))?.permissions).toEqual([]);
      });

      it('revocation is visible on the very next read', async () => {
        const actor = await newUser(['customer', 'admin']);
        const t = await newUser();
        await staff.addAudited({
          targetId: t.id,
          permissions: ['users.view'],
          actorId: actor.id,
          audit: staffAudit('staff.add', t.id),
        });
        expect((await users.findAuthUser(t.uid))?.permissions).toEqual(['users.view']);
        await staff.setPermissionsAudited({
          targetId: t.id,
          permissions: [],
          actorId: actor.id,
          audit: staffAudit('staff.permissions.set', t.id),
        });
        expect((await users.findAuthUser(t.uid))?.permissions).toEqual([]);
      });

      it('findByEmailHash finds exactly the user with that blind index', async () => {
        const hash = `h-${randomUUID()}`;
        const u = await newUser(['customer'], hash);
        expect((await users.findByEmailHash(hash))?.id).toBe(u.id);
        expect(await users.findByEmailHash('nope')).toBeNull();
      });
    });

    describe('DrizzleTrainingRepository: admin content', () => {
      const moduleInput = (slug: string) => ({
        slug,
        titleEn: slug,
        titleHi: null,
        descriptionEn: null,
        descriptionHi: null,
        videoUrl: 'https://videos.example.com/v.mp4',
        required: true,
        position: 5,
        passPercent: 70,
        quiz: [
          { id: 'q1', text: { en: 'Q' }, options: [{ en: 'A' }, { en: 'B' }], correctIndex: 1 },
        ],
      });

      it('create + update + soft delete, each with its audit row; progress survives a delete', async () => {
        const actor = await newUser(['customer', 'admin']);
        const slug = `mod-${randomUUID().slice(0, 8)}`;
        const created = await training.createModuleAudited(moduleInput(slug), actor.id, (_b, a) =>
          txAudit('training.module.create', a!.id),
        );
        expect(created.ok).toBe(true);
        if (!created.ok) return;
        const id = created.module.id;
        expect(created.module.quiz?.[0]?.correctIndex).toBe(1);
        expect(await audits('training.module.create', id)).toHaveLength(1);

        const dup = await training.createModuleAudited(moduleInput(slug), actor.id, () =>
          txAudit('training.module.create', 'x'),
        );
        expect(dup).toEqual({ ok: false, reason: 'slug_taken' });

        const upd = await training.updateModuleAudited(
          id,
          { titleEn: 'New', quiz: null, titleHi: null },
          actor.id,
          (b, a) => ({
            ...txAudit('training.module.update', id),
            before: { title: b?.titleEn },
            after: { title: a?.titleEn },
          }),
        );
        expect(upd.ok && upd.module).toMatchObject({ titleEn: 'New', quiz: null, slug });
        const [urow] = await audits('training.module.update', id);
        expect(urow).toMatchObject({ before: { title: slug }, after: { title: 'New' } });

        const other = await training.createModuleAudited(
          moduleInput(`${slug}-b`),
          actor.id,
          (_b, a) => txAudit('training.module.create', a!.id),
        );
        expect(
          await training.updateModuleAudited(id, { slug: `${slug}-b` }, actor.id, () =>
            txAudit('x', id),
          ),
        ).toEqual({ ok: false, reason: 'slug_taken' });
        expect(other.ok).toBe(true);

        // progress for a pandit, then retire the module
        const applicant = await newUser();
        const [prof] = await sql<
          { id: string }[]
        >`insert into pandit_profiles (user_id) values (${applicant.id}) returning id`;
        await sql`insert into pandit_training_progress (pandit_id, module_id, video_completed_at) values (${prof!.id}, ${id}, now())`;
        expect(
          await training.deactivateModuleAudited(id, actor.id, (b) => ({
            ...txAudit('training.module.delete', id),
            before: { slug: b?.slug },
          })),
        ).toBe(true);
        expect((await training.listModules()).map((m) => m.id)).not.toContain(id);
        expect(await training.findModule(id)).toBeNull();
        expect(await training.deactivateModuleAudited(id, actor.id, () => txAudit('x', id))).toBe(
          false,
        );
        expect(
          await training.updateModuleAudited(id, { titleEn: 'x' }, actor.id, () =>
            txAudit('x', id),
          ),
        ).toEqual({ ok: false, reason: 'not_found' });
        const [kept] = await sql<
          { n: number }[]
        >`select count(*)::int as n from pandit_training_progress where module_id = ${id}`;
        expect(kept?.n).toBe(1);
      });

      it('a failing audit builder rolls the module back', async () => {
        const actor = await newUser(['customer', 'admin']);
        const slug = `rb-${randomUUID().slice(0, 8)}`;
        await expect(
          training.createModuleAudited(moduleInput(slug), actor.id, () => {
            throw new Error('audit boom');
          }),
        ).rejects.toThrow('audit boom');
        const [n] = await sql<
          { n: number }[]
        >`select count(*)::int as n from training_modules where slug = ${slug}`;
        expect(n?.n).toBe(0);
      });

      it('policy versions are gapless and unique even when published concurrently', async () => {
        const actor = await newUser(['customer', 'admin']);
        const publish = (i: number) =>
          training.createPolicyAudited(
            {
              kind: 'code_of_conduct',
              titleEn: `Code ${i}`,
              titleHi: null,
              bodyEn: `Body ${i}`,
              bodyHi: null,
              required: true,
            },
            actor.id,
            (p) => ({ ...txAudit('policy.create', p.id), after: { version: p.version } }),
          );
        const made = await Promise.all([1, 2, 3, 4, 5].map(publish));
        expect(made.map((p) => p.version).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
        const all = (await training.listAllPolicies()).filter((p) => p.kind === 'code_of_conduct');
        expect(all.map((p) => p.version)).toEqual([5, 4, 3, 2, 1]);
        expect(
          (await training.listLatestPolicies()).find((p) => p.kind === 'code_of_conduct')?.version,
        ).toBe(5);

        // another kind starts at 1 and is independent
        const agreement = await training.createPolicyAudited(
          {
            kind: 'pandit_agreement',
            titleEn: 'A',
            titleHi: null,
            bodyEn: 'B',
            bodyHi: null,
            required: true,
          },
          actor.id,
          (p) => txAudit('policy.create', p.id),
        );
        expect(agreement.version).toBe(1);
        expect(agreement.createdAt).toBeInstanceOf(Date);
        expect(await audits('policy.create', agreement.id)).toHaveLength(1);
      });
    });
  },
);

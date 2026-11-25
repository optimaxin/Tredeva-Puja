import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { DrizzleHiringRepository } from '../src/modules/hiring/drizzle/drizzle-hiring.repository.js';
import {
  DuplicateHiringIdentityError,
  ReferenceCodeTakenError,
  type HiringTransitionInput,
} from '../src/modules/hiring/repositories/hiring.repository.js';
import { planHiringTransition } from '../src/modules/hiring/hiring-state-machine.js';
import type { TxAudit } from '../src/modules/pandits/repositories/records.js';
import { DrizzleUsersRepository } from '../src/modules/users/drizzle/drizzle-users.repository.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS. Builds a
 * throwaway schema from 0001 + 0004 + 0005 (its Storage bucket block is cut out: it writes to the
 * shared `storage` schema) + 0006 + 0007 + 0008, exercises the constraints and the real Drizzle hiring and
 * users repositories, then drops the schema. Nothing is ever written to `public`.
 */
const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (n: string) => readFileSync(resolve(dir, n), 'utf8');
const full0005 = read('0005_pandits.sql');
const marker = full0005.indexOf('-- Private Storage bucket for KYC documents');
const migration0005 = full0005.slice(0, full0005.lastIndexOf('-- ----', marker));
const migration0007 = read('0007_hiring.sql');
const migration0008 = read('0008_hiring_travel.sql');

describe.skipIf(!url)('public hiring (real Postgres)', { timeout: 120_000 }, () => {
  const schemaName = `hr_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let hiring: DrizzleHiringRepository;
  let users: DrizzleUsersRepository;
  let seq = 0;
  const idx0007 = { before: -1, after: -2 };

  const CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  /** A unique, valid reference code per call (base-31 counter). */
  const code = () => {
    let n = ++seq;
    let out = '';
    for (let i = 0; i < 6; i++) {
      out = CHARSET[n % CHARSET.length] + out;
      n = Math.floor(n / CHARSET.length);
    }
    return `TP-${out}`;
  };
  const hex = (n: number) => String(n).padStart(64, '0');
  const newApp = async (patch: { pan?: string; aadhaar?: string; status?: string } = {}) => {
    const rec = await hiring.create({
      referenceCode: code(),
      accessTokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
    });
    if (patch.pan || patch.aadhaar) {
      await sql`update hiring_applications set pan_hash = ${patch.pan ?? null}, aadhaar_hash = ${patch.aadhaar ?? null} where id = ${rec.id}`;
    }
    if (patch.status)
      await sql.unsafe(
        `update hiring_applications set status = '${patch.status}' where id = '${rec.id}'`,
      );
    return rec;
  };
  const audit = (action: string, targetId: string): TxAudit => ({
    action,
    targetType: 'hiring_application',
    targetId,
    requestId: 'req-1',
    ip: '203.0.113.1',
    before: { status: 'x' },
    after: { status: 'y', email: 'someone@example.com' },
  });
  const transitionInput = (
    applicationId: string,
    action: Parameters<typeof planHiringTransition>[1],
    from: Parameters<typeof planHiringTransition>[0],
    extra: Partial<HiringTransitionInput> = {},
  ): HiringTransitionInput => {
    const plan = planHiringTransition(from, action);
    return {
      applicationId,
      action,
      from,
      to: plan.to,
      effects: plan.effects,
      actorUserId: null,
      note: null,
      ...extra,
    };
  };
  const newUser = async (label: string) => {
    const [u] = await sql<{ id: string }[]>`
      insert into users (firebase_uid) values (${`fb-${label}-${randomUUID()}`}) returning id`;
    return u!.id;
  };
  const reject = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as {
        code?: string;
        constraint_name?: string;
        cause?: { code?: string; constraint_name?: string };
      };
    }
    throw new Error('expected a rejection');
  };
  const constraintOf = (e: { constraint_name?: string; cause?: { constraint_name?: string } }) =>
    e.constraint_name ?? e.cause?.constraint_name;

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
    await sql.unsafe(read('0006_staff.sql'));
    // A user and a staff permission written before 0007 must survive it.
    await sql.unsafe(
      `insert into users (id, firebase_uid) values ('00000000-0000-4000-8000-0000000000aa', 'legacy')`,
    );
    await sql.unsafe(
      `insert into user_roles (user_id, role) values ('00000000-0000-4000-8000-0000000000aa', 'staff')`,
    );
    await sql.unsafe(
      `insert into staff_permissions (user_id, permission) values ('00000000-0000-4000-8000-0000000000aa', 'pandits.view')`,
    );
    await sql.unsafe(migration0007);
    // 0007 must be safe to re-run. That can only be shown BEFORE 0008 (which drops what 0007 indexes).
    const indexCount = async () =>
      (
        await sql<
          { n: number }[]
        >`select count(*)::int as n from pg_indexes where schemaname = ${schemaName}`
      )[0]!.n;
    idx0007.before = await indexCount();
    await sql.unsafe(migration0007);
    idx0007.after = await indexCount();
    // A draft written before 0008 (with the old map data) must survive it, minus the dropped columns.
    await sql.unsafe(
      `insert into hiring_applications (id, reference_code, access_token_hash, status, full_name,
         service_location, service_radius_km, service_address_text)
       values ('00000000-0000-4000-8000-0000000000bb', 'TP-LEGACY', '${'2'.repeat(64)}', 'draft', 'Legacy Draft',
         ST_SetSRID(ST_MakePoint(82.9739, 25.3176), 4326)::geography, 15, 'Varanasi')`,
    );
    await sql.unsafe(migration0008);
    const db = { client: drizzle(sql, { schema }) } as unknown as DbService;
    hiring = new DrizzleHiringRepository(db);
    users = new DrizzleUsersRepository(db);
  });

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  describe('migration 0008 (travel preferences)', () => {
    const columns = async (table: string) =>
      (
        await sql<
          { column_name: string }[]
        >`select column_name from information_schema.columns where table_schema = ${schemaName} and table_name = ${table}`
      ).map((c) => c.column_name);

    it('adds the travel columns to both tables and drops the old service columns from hiring', async () => {
      const hiringCols = await columns('hiring_applications');
      expect(hiringCols).toEqual(
        expect.arrayContaining(['travel_outside_city', 'travel_outside_india', 'travel_radius_km']),
      );
      for (const gone of ['service_location', 'service_radius_km', 'service_address_text']) {
        expect(hiringCols).not.toContain(gone);
      }
      const profileCols = await columns('pandit_profiles');
      expect(profileCols).toEqual(
        expect.arrayContaining([
          'travel_outside_city',
          'travel_outside_india',
          'travel_radius_km',
          'service_location', // the pandit's own base location stays on the profile
          'service_radius_km',
        ]),
      );
    });

    it('keeps rows written before it (the old map data is simply gone) and is idempotent', async () => {
      const [legacy] = await sql<
        {
          full_name: string;
          travel_radius_km: number | null;
          travel_outside_city: boolean | null;
        }[]
      >`select full_name, travel_radius_km, travel_outside_city from hiring_applications where reference_code = 'TP-LEGACY'`;
      expect(legacy).toEqual({
        full_name: 'Legacy Draft',
        travel_radius_km: null,
        travel_outside_city: null,
      });
      const count = async () =>
        (
          await sql<
            { n: number }[]
          >`select count(*)::int as n from pg_indexes where schemaname = ${schemaName}`
        )[0]!.n;
      const before = await count();
      await sql.unsafe(migration0008);
      expect(await count()).toBe(before);
      expect(await columns('hiring_applications')).not.toContain('service_location');
    });

    it('refuses to drop the old columns while a SUBMITTED application still holds service data, and changes nothing', async () => {
      const guard = `${schemaName}_g`;
      await admin.unsafe(`create schema ${guard}`);
      const g = postgres(url as string, {
        max: 1,
        prepare: false,
        onnotice: () => undefined,
        connection: { search_path: `${guard},extensions,public` },
      });
      try {
        await g.unsafe(read('0001_identity.sql'));
        await g.unsafe(read('0004_phone_verified.sql'));
        await g.unsafe(migration0005);
        await g.unsafe(read('0006_staff.sql'));
        await g.unsafe(migration0007);
        await g.unsafe(
          `insert into hiring_applications (reference_code, access_token_hash, status,
             service_location, service_radius_km)
           values ('TP-GUARD2', '${'1'.repeat(64)}', 'submitted',
             ST_SetSRID(ST_MakePoint(82.9, 25.3), 4326)::geography, 10)`,
        );
        const e = await reject(g.unsafe(migration0008));
        expect(JSON.stringify(e)).toContain('0008 refused');
        // all-or-nothing: the new columns were not added either, and the data is intact
        const cols = (
          await g<
            { column_name: string }[]
          >`select column_name from information_schema.columns where table_schema = ${guard} and table_name = 'hiring_applications'`
        ).map((c) => c.column_name);
        expect(cols).toContain('service_radius_km');
        expect(cols).not.toContain('travel_radius_km');
        // once the draft-only rule is satisfied (a draft with a pin is fine) it goes through
        await g.unsafe(`update hiring_applications set status = 'draft'`);
        await g.unsafe(migration0008);
        expect(
          (
            await g<
              { column_name: string }[]
            >`select column_name from information_schema.columns where table_schema = ${guard} and table_name = 'hiring_applications'`
          ).map((c) => c.column_name),
        ).toContain('travel_radius_km');
      } finally {
        await g.end({ timeout: 5 });
        await admin.unsafe(`drop schema if exists ${guard} cascade`);
      }
    });
  });

  describe('migration 0007', () => {
    it('is idempotent (re-run before 0008 leaves the indexes unchanged)', () => {
      expect(idx0007.before).toBeGreaterThan(0);
      expect(idx0007.after).toBe(idx0007.before);
    });

    it('enables RLS with no policies on the four new tables', async () => {
      for (const table of [
        'hiring_applications',
        'hiring_documents',
        'hiring_status_events',
        'hiring_interviews',
      ]) {
        const [t] = await sql<{ relrowsecurity: boolean }[]>`
          select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = ${schemaName} and c.relname = ${table}`;
        expect(t?.relrowsecurity, table).toBe(true);
        const [p] = await sql<
          { n: number }[]
        >`select count(*)::int as n from pg_policies where schemaname = ${schemaName} and tablename = ${table}`;
        expect(p!.n, table).toBe(0);
      }
    });

    it('adds users.must_change_password (default false) without touching existing rows', async () => {
      const [u] = await sql<{ must_change_password: boolean; password_baseline_at: Date | null }[]>`
        select must_change_password, password_baseline_at from users where id = '00000000-0000-4000-8000-0000000000aa'`;
      expect(u).toEqual({ must_change_password: false, password_baseline_at: null });
    });

    it('widens staff_permissions to the hiring.* permissions and keeps existing rows', async () => {
      const id = await newUser('staffper');
      await sql`insert into user_roles (user_id, role) values (${id}, 'staff')`;
      for (const p of ['hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts']) {
        await sql`insert into staff_permissions (user_id, permission) values (${id}, ${p})`;
      }
      const e = await reject(
        sql`insert into staff_permissions (user_id, permission) values (${id}, 'hiring.nuke')`,
      );
      expect(constraintOf(e)).toBe('staff_permissions_permission_check');
      const [legacy] = await sql<{ permission: string }[]>`
        select permission from staff_permissions where user_id = '00000000-0000-4000-8000-0000000000aa'`;
      expect(legacy!.permission).toBe('pandits.view');
    });

    it('has the partial draft index and no longer a GiST index on the (dropped) service location', async () => {
      const idx = await sql<
        { indexname: string }[]
      >`select indexname from pg_indexes where schemaname = ${schemaName} and tablename = 'hiring_applications'`;
      const names = idx.map((i) => i.indexname);
      expect(names).not.toContain('hiring_applications_service_location_gist_idx');
      expect(names).toEqual(
        expect.arrayContaining([
          'hiring_applications_draft_idx',
          'hiring_applications_aadhaar_hash_key',
          'hiring_applications_pan_hash_key',
          'hiring_applications_reference_code_key',
          'hiring_applications_access_token_hash_key',
        ]),
      );
    });
  });

  describe('constraints', () => {
    const insertApp = (extra: Record<string, unknown> = {}) => {
      const cols = {
        reference_code: code(),
        access_token_hash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        ...extra,
      };
      return sql`insert into hiring_applications ${sql(cols)}`;
    };

    it('rejects an unknown status, gender, travel radius and a radius without travelling', async () => {
      expect(constraintOf(await reject(insertApp({ status: 'approved' })))).toBe(
        'hiring_applications_status_check',
      );
      expect(constraintOf(await reject(insertApp({ gender: 'x' })))).toBe(
        'hiring_applications_gender_check',
      );
      for (const bad of [0, 3001]) {
        expect(
          constraintOf(
            await reject(insertApp({ travel_outside_city: true, travel_radius_km: bad })),
          ),
        ).toBe('hiring_applications_travel_radius_check');
      }
      // a radius needs travel_outside_city = true (null and false both refuse it)
      for (const city of [null, false]) {
        expect(
          constraintOf(
            await reject(insertApp({ travel_outside_city: city, travel_radius_km: 10 })),
          ),
        ).toBe('hiring_applications_travel_consistency_check');
      }
      await insertApp({ travel_outside_city: true, travel_radius_km: 3000 });
      await insertApp({ travel_outside_city: false, travel_outside_india: true });
      expect(constraintOf(await reject(insertApp({ experience_years: 99 })))).toBe(
        'hiring_applications_experience_check',
      );
    });

    it('a user can only be attached to an account_created application, and may be detached later', async () => {
      const uid = await newUser('att');
      expect(constraintOf(await reject(insertApp({ user_id: uid, status: 'passed' })))).toBe(
        'hiring_applications_user_check',
      );
      await insertApp({ user_id: uid, status: 'account_created' });
      await sql`delete from users where id = ${uid}`; // ON DELETE SET NULL must not trip the check
      const [row] = await sql<
        { status: string; user_id: string | null }[]
      >`select status, user_id from hiring_applications where status = 'account_created' and user_id is null`;
      expect(row).toEqual({ status: 'account_created', user_id: null });
    });

    it('reference codes and token hashes are unique; one user per application', async () => {
      const ref = code();
      const hash = randomUUID().replaceAll('-', '').padEnd(64, '0');
      await sql`insert into hiring_applications (reference_code, access_token_hash) values (${ref}, ${hash})`;
      const dupRef = await reject(
        sql`insert into hiring_applications (reference_code, access_token_hash) values (${ref}, ${randomUUID().replaceAll('-', '').padEnd(64, '0')})`,
      );
      expect(constraintOf(dupRef)).toBe('hiring_applications_reference_code_key');
      const dupHash = await reject(
        sql`insert into hiring_applications (reference_code, access_token_hash) values (${code()}, ${hash})`,
      );
      expect(constraintOf(dupHash)).toBe('hiring_applications_access_token_hash_key');
    });

    it('PAN and Aadhaar hashes are unique only among drafts-excluded, rejected-excluded applications', async () => {
      const pan = hex(++seq);
      const aad = hex(1000 + ++seq);
      await insertApp({ pan_hash: pan, aadhaar_hash: aad, status: 'draft' });
      await insertApp({ pan_hash: pan, aadhaar_hash: aad, status: 'draft' }); // two drafts may share
      await insertApp({ pan_hash: pan, aadhaar_hash: aad, status: 'submitted' });
      expect(constraintOf(await reject(insertApp({ pan_hash: pan, status: 'submitted' })))).toBe(
        'hiring_applications_pan_hash_key',
      );
      expect(constraintOf(await reject(insertApp({ aadhaar_hash: aad, status: 'passed' })))).toBe(
        'hiring_applications_aadhaar_hash_key',
      );
      await insertApp({ pan_hash: pan, aadhaar_hash: aad, status: 'rejected' }); // rejected holds nothing
      await insertApp({ pan_hash: null, aadhaar_hash: null, status: 'submitted' }); // nulls never collide
      await insertApp({ pan_hash: null, aadhaar_hash: null, status: 'submitted' });
    });

    it('documents: one photo/aadhaar/pan per application, mime and size limits, cascade delete', async () => {
      const app = await newApp();
      const ins = (kind: string, path: string, mime = 'image/jpeg', size = 100) =>
        sql`insert into hiring_documents (application_id, kind, storage_path, mime_type, size_bytes) values (${app.id}, ${kind}, ${path}, ${mime}, ${size})`;
      await ins('photo', `applications/${app.id}/a.jpg`);
      expect(constraintOf(await reject(ins('photo', `applications/${app.id}/b.jpg`)))).toBe(
        'hiring_documents_single_kind_key',
      );
      await ins('education', `applications/${app.id}/e1.jpg`);
      await ins('education', `applications/${app.id}/e2.jpg`);
      expect(constraintOf(await reject(ins('education', `applications/${app.id}/e1.jpg`)))).toBe(
        'hiring_documents_storage_path_key',
      );
      expect(
        constraintOf(
          await reject(ins('other', `applications/${app.id}/x.exe`, 'application/x-msdownload')),
        ),
      ).toBe('hiring_documents_mime_check');
      expect(
        constraintOf(
          await reject(ins('other', `applications/${app.id}/big.jpg`, 'image/jpeg', 6_000_000)),
        ),
      ).toBe('hiring_documents_size_check');
      expect(constraintOf(await reject(ins('selfie', `applications/${app.id}/s.jpg`)))).toBe(
        'hiring_documents_kind_check',
      );
      await sql`delete from hiring_applications where id = ${app.id}`;
      const [n] = await sql<
        { n: number }[]
      >`select count(*)::int as n from hiring_documents where application_id = ${app.id}`;
      expect(n!.n).toBe(0);
    });

    it('interviews: one open interview per application, https links only', async () => {
      const app = await newApp();
      const ins = (url = 'https://meet.google.com/x', outcome = 'scheduled') =>
        sql`insert into hiring_interviews (application_id, scheduled_at, meet_url, outcome) values (${app.id}, now() + interval '1 day', ${url}, ${outcome})`;
      await ins();
      expect(constraintOf(await reject(ins()))).toBe('hiring_interviews_one_open_key');
      await ins('https://meet.google.com/y', 'passed'); // closed ones do not count
      expect(constraintOf(await reject(ins('http://insecure.example', 'failed')))).toBe(
        'hiring_interviews_meet_url_check',
      );
    });
  });

  describe('DrizzleHiringRepository', () => {
    it('creates a draft and finds it by id, token hash and reference code; a taken code is ReferenceCodeTakenError', async () => {
      const ref = code();
      const hash = randomUUID().replaceAll('-', '').padEnd(64, '0');
      const rec = await hiring.create({ referenceCode: ref, accessTokenHash: hash });
      expect(rec).toMatchObject({
        status: 'draft',
        referenceCode: ref,
        userId: null,
        education: [],
        weeklyAvailability: [],
      });
      expect((await hiring.findById(rec.id))!.id).toBe(rec.id);
      expect((await hiring.findByTokenHash(hash))!.id).toBe(rec.id);
      expect((await hiring.findByReference(ref))!.id).toBe(rec.id);
      expect(await hiring.findByTokenHash('0'.repeat(64))).toBeNull();
      await expect(
        hiring.create({
          referenceCode: ref,
          accessTokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        }),
      ).rejects.toBeInstanceOf(ReferenceCodeTakenError);
    });

    it('update saves every field type (geography, arrays, jsonb) and is refused outside the allowed statuses', async () => {
      const rec = await newApp();
      const out = await hiring.update(
        rec.id,
        {
          fullName: 'Pt. Test',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          dateOfBirth: '1985-04-12',
          gender: 'male',
          education: [{ degree: 'Shastri', institution: 'SSU', year: 2005 }],
          experienceYears: 12,
          specializations: ['griha-pravesh'],
          languages: ['hi', 'sa'],
          travelOutsideCity: true,
          travelOutsideIndia: false,
          travelRadiusKm: 250,
          weeklyAvailability: [{ weekday: 1, start: '06:00', end: '12:00' }],
          consentAcceptedAt: new Date('2026-05-01T00:00:00Z'),
          consentIp: '203.0.113.5',
        },
        ['draft', 'changes_requested'],
      );
      expect(out).toMatchObject({
        fullName: 'Pt. Test',
        dateOfBirth: '1985-04-12',
        specializations: ['griha-pravesh'],
        travelOutsideCity: true,
        travelOutsideIndia: false,
        travelRadiusKm: 250,
        weeklyAvailability: [{ weekday: 1, start: '06:00', end: '12:00' }],
      });
      const [row] = await sql<
        { consent_ip: string }[]
      >`select consent_ip from hiring_applications where id = ${rec.id}`;
      expect(row!.consent_ip).toBe('203.0.113.5');
      // switching to "no" while clearing the radius in the same update is allowed ...
      expect(
        await hiring.update(rec.id, { travelOutsideCity: false, travelRadiusKm: null }, ['draft']),
      ).toMatchObject({ travelOutsideCity: false, travelRadiusKm: null });
      // ... but the database itself refuses to keep a radius for someone who does not travel
      const e = await reject(hiring.update(rec.id, { travelRadiusKm: 10 }, ['draft']));
      expect(constraintOf(e)).toBe('hiring_applications_travel_consistency_check');
      // locked statuses
      await sql`update hiring_applications set status = 'submitted' where id = ${rec.id}`;
      expect(await hiring.update(rec.id, { bio: 'x' }, ['draft', 'changes_requested'])).toBeNull();
      expect(await hiring.update(randomUUID(), { bio: 'x' }, ['draft'])).toBeNull();
    });

    it('update refuses a PAN/Aadhaar held by another open application or by an existing pandit', async () => {
      const heldPan = hex(5000 + ++seq);
      const heldAadhaar = hex(6000 + ++seq);
      await newApp({ pan: heldPan, aadhaar: heldAadhaar, status: 'submitted' });
      const mine = await newApp();
      await expect(hiring.update(mine.id, { panHash: heldPan }, ['draft'])).rejects.toMatchObject({
        field: 'pan',
      });
      await expect(
        hiring.update(mine.id, { aadhaarHash: heldAadhaar }, ['draft']),
      ).rejects.toMatchObject({ field: 'aadhaar' });
      // a rejected holder releases it
      const freed = hex(7000 + ++seq);
      await newApp({ pan: freed, status: 'rejected' });
      await expect(hiring.update(mine.id, { panHash: freed }, ['draft'])).resolves.toBeDefined();
      // an existing pandit holds it too
      const uid = await newUser('pandit');
      const panditPan = hex(8000 + ++seq);
      const panditAadhaar = hex(9000 + ++seq);
      await sql`insert into pandit_profiles (user_id, pan_hash, aadhaar_hash) values (${uid}, ${panditPan}, ${panditAadhaar})`;
      await expect(
        hiring.update(mine.id, { panHash: panditPan }, ['draft']),
      ).rejects.toBeInstanceOf(DuplicateHiringIdentityError);
      await expect(
        hiring.update(mine.id, { aadhaarHash: panditAadhaar }, ['draft']),
      ).rejects.toBeInstanceOf(DuplicateHiringIdentityError);
    });

    it('documents: save, replace single kinds, cap multi kinds, remove, locked, and the review writes its audit row', async () => {
      const app = await newApp();
      const save = (
        kind: 'photo' | 'education',
        path: string,
        extra: { replaceId?: string; statuses?: ('draft' | 'submitted')[] } = {},
      ) =>
        hiring.saveDocument({
          applicationId: app.id,
          kind,
          storagePath: path,
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          replaceId: extra.replaceId,
          maxPerMultiKind: 2,
          onlyStatuses: extra.statuses ?? ['draft'],
        });
      const first = await save('photo', `applications/${app.id}/p1.jpg`);
      expect(first).toMatchObject({ ok: true, replaced: null });
      const second = await save('photo', `applications/${app.id}/p2.jpg`);
      expect(second.ok && second.replaced?.storagePath).toBe(`applications/${app.id}/p1.jpg`);
      const e1 = await save('education', `applications/${app.id}/e1.jpg`);
      await save('education', `applications/${app.id}/e2.jpg`);
      expect(await save('education', `applications/${app.id}/e3.jpg`)).toEqual({
        ok: false,
        reason: 'limit',
      });
      expect(
        await save('education', `applications/${app.id}/e4.jpg`, { replaceId: randomUUID() }),
      ).toEqual({ ok: false, reason: 'replace_not_found' });
      const swapped = await save('education', `applications/${app.id}/e5.jpg`, {
        replaceId: e1.ok ? e1.document.id : '',
      });
      expect(swapped.ok && swapped.replaced?.id).toBe(e1.ok ? e1.document.id : '');
      expect(
        await save('photo', `applications/${app.id}/p3.jpg`, { statuses: ['submitted'] }),
      ).toEqual({ ok: false, reason: 'locked' });
      expect(
        await hiring.saveDocument({
          applicationId: randomUUID(),
          kind: 'photo',
          storagePath: 'x',
          mimeType: 'image/jpeg',
          sizeBytes: 1,
          maxPerMultiKind: 2,
          onlyStatuses: ['draft'],
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect((await hiring.listDocuments(app.id)).map((d) => d.kind).sort()).toEqual([
        'education',
        'education',
        'photo',
      ]);

      // review + audit in one transaction
      const reviewer = await newUser('reviewer');
      const photo = (await hiring.listDocuments(app.id)).find((d) => d.kind === 'photo')!;
      const reviewed = await hiring.reviewDocument({
        applicationId: app.id,
        documentId: photo.id,
        review: 'accepted',
        note: null,
        reviewerId: reviewer,
        audit: audit('hiring.document.review', photo.id),
      });
      expect(reviewed).toMatchObject({ review: 'accepted' });
      const [a] = await sql<
        { actor_user_id: string; after: { email: string } }[]
      >`select actor_user_id, after from admin_audit_log where action = 'hiring.document.review' and target_id = ${photo.id}`;
      expect(a!.actor_user_id).toBe(reviewer);
      expect(a!.after.email).toBe('[REDACTED]'); // PII redacted before storing
      expect(
        await hiring.reviewDocument({
          applicationId: randomUUID(),
          documentId: photo.id,
          review: 'accepted',
          note: null,
          reviewerId: reviewer,
          audit: audit('x', 'y'),
        }),
      ).toBeNull();

      // removal
      expect(await hiring.removeDocument(app.id, photo.id, ['submitted'])).toEqual({
        ok: false,
        reason: 'locked',
      });
      expect(await hiring.removeDocument(app.id, randomUUID(), ['draft'])).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect((await hiring.removeDocument(app.id, photo.id, ['draft'])).ok).toBe(true);
    });

    it('transition: status, event, interview and audit commit together; a stale `from` is state_changed', async () => {
      const app = await newApp({ status: 'submitted' });
      const reviewer = await newUser('rev');
      const when = new Date(Date.now() + 86_400_000);
      const scheduled = await hiring.transition(
        transitionInput(app.id, 'schedule_interview', 'submitted', {
          actorUserId: reviewer,
          interview: {
            kind: 'schedule',
            scheduledAt: when,
            meetUrl: 'https://meet.google.com/a',
            note: null,
          },
          audit: audit('hiring.schedule_interview', app.id),
        }),
      );
      expect(scheduled.ok && scheduled.record.status).toBe('interview_scheduled');
      // reschedule: same open interview row is updated
      const later = new Date(Date.now() + 3 * 86_400_000);
      await hiring.transition(
        transitionInput(app.id, 'schedule_interview', 'interview_scheduled', {
          actorUserId: reviewer,
          interview: {
            kind: 'schedule',
            scheduledAt: later,
            meetUrl: 'https://meet.google.com/b',
            note: null,
          },
        }),
      );
      const interviews = await hiring.listInterviews(app.id);
      expect(interviews).toHaveLength(1);
      expect(interviews[0]).toMatchObject({
        meetUrl: 'https://meet.google.com/b',
        outcome: 'scheduled',
      });

      expect(
        await hiring.transition(transitionInput(app.id, 'schedule_interview', 'submitted')),
      ).toEqual({ ok: false, reason: 'state_changed' });
      expect(
        await hiring.transition(transitionInput(randomUUID(), 'pass', 'interview_scheduled')),
      ).toEqual({ ok: false, reason: 'not_found' });

      const passed = await hiring.transition(
        transitionInput(app.id, 'pass', 'interview_scheduled', {
          actorUserId: reviewer,
          note: 'strong',
          reviewNote: null,
          interview: { kind: 'close', outcome: 'passed', note: 'strong' },
          audit: audit('hiring.pass', app.id),
        }),
      );
      expect(passed.ok && passed.record.status).toBe('passed');
      expect((await hiring.listInterviews(app.id))[0]!.outcome).toBe('passed');
      const events = await hiring.listEvents(app.id);
      expect(events.map((e) => e.action)).toEqual([
        'pass',
        'schedule_interview',
        'schedule_interview',
      ]);
      expect(events[0]).toMatchObject({
        fromStatus: 'interview_scheduled',
        toStatus: 'passed',
        note: 'strong',
        actorUserId: reviewer,
      });
      const rows =
        await sql`select 1 from admin_audit_log where target_id = ${app.id} and action in ('hiring.schedule_interview', 'hiring.pass')`;
      expect(rows).toHaveLength(2);
    });

    it('submit stamps submitted_at, clears the note, and a held identity makes it a DuplicateHiringIdentityError (rolled back)', async () => {
      const pan = hex(11000 + ++seq);
      await newApp({ pan, status: 'submitted' });
      const dup = await newApp({ pan });
      await expect(
        hiring.transition(transitionInput(dup.id, 'submit', 'draft')),
      ).rejects.toBeInstanceOf(DuplicateHiringIdentityError);
      expect((await hiring.findById(dup.id))!.status).toBe('draft');
      expect(await hiring.listEvents(dup.id)).toEqual([]);

      const ok = await newApp();
      await sql`update hiring_applications set review_note = 'old' where id = ${ok.id}`;
      const res = await hiring.transition(
        transitionInput(ok.id, 'submit', 'draft', { reviewNote: null }),
      );
      expect(res.ok && res.record.submittedAt).toBeInstanceOf(Date);
      expect(res.ok && res.record.reviewNote).toBeNull();
    });

    it('a failing audit insert rolls the whole transition back', async () => {
      const app = await newApp({ status: 'submitted' });
      const bad = transitionInput(app.id, 'reject', 'submitted', {
        actorUserId: randomUUID(), // no such user: the audit FK fails inside the transaction
        note: 'no',
        audit: audit('hiring.reject', app.id),
      });
      await expect(hiring.transition(bad)).rejects.toBeDefined();
      expect((await hiring.findById(app.id))!.status).toBe('submitted');
      expect(await hiring.listEvents(app.id)).toEqual([]);
    });

    it('adminList: queue order, drafts hidden, status filter, name prefix, reference code, keyset paging, document counts', async () => {
      await sql`delete from hiring_applications`;
      const a = await newApp({ status: 'submitted' });
      const b = await newApp({ status: 'submitted' });
      const c = await newApp({ status: 'rejected' });
      const draft = await newApp();
      await sql`update hiring_applications set submitted_at = now() - interval '3 hour', full_name = 'Asha Devi' where id = ${a.id}`;
      await sql`update hiring_applications set submitted_at = now() - interval '2 hour', full_name = 'Bhanu Prakash' where id = ${b.id}`;
      await sql`update hiring_applications set full_name = '50%_off' where id = ${c.id}`;
      await sql`insert into hiring_documents (application_id, kind, storage_path, mime_type, size_bytes, review) values (${a.id}, 'photo', ${`p/${a.id}/1`}, 'image/jpeg', 5, 'accepted'), (${a.id}, 'other', ${`p/${a.id}/2`}, 'image/jpeg', 5, 'uploaded')`;

      const queue = await hiring.adminList({ status: 'submitted', order: 'submitted', limit: 10 });
      expect(queue.map((r) => r.record.id)).toEqual([a.id, b.id]);
      expect(queue[0]).toMatchObject({ documentsTotal: 2, documentsAccepted: 1 });
      const newest = await hiring.adminList({ order: 'newest', limit: 10 });
      expect(newest.map((r) => r.record.id)).not.toContain(draft.id);
      expect(newest).toHaveLength(3);
      expect(
        (await hiring.adminList({ status: 'draft', order: 'newest', limit: 10 })).map(
          (r) => r.record.id,
        ),
      ).toEqual([draft.id]);
      expect(
        (await hiring.adminList({ q: 'asha', order: 'newest', limit: 10 })).map((r) => r.record.id),
      ).toEqual([a.id]);
      expect(
        (await hiring.adminList({ q: '50%', order: 'newest', limit: 10 })).map((r) => r.record.id),
      ).toEqual([c.id]); // LIKE wildcards are escaped
      expect(await hiring.adminList({ q: '%', order: 'newest', limit: 10 })).toHaveLength(0);
      expect(
        (await hiring.adminList({ q: b.referenceCode, order: 'newest', limit: 10 })).map(
          (r) => r.record.id,
        ),
      ).toEqual([b.id]);

      const p1 = await hiring.adminList({ status: 'submitted', order: 'submitted', limit: 1 });
      const p2 = await hiring.adminList({
        status: 'submitted',
        order: 'submitted',
        limit: 1,
        after: { ts: p1[0]!.cursorTs, id: p1[0]!.record.id },
      });
      expect([p1[0]!.record.id, p2[0]!.record.id]).toEqual([a.id, b.id]);
      expect(p1[0]!.cursorTs).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
      expect(await hiring.counts()).toMatchObject({
        draft: 1,
        submitted: 2,
        rejected: 1,
        passed: 0,
        account_created: 0,
      });
    });
  });

  describe('createAccount', () => {
    async function passedApplication(extra: { pan?: string; aadhaar?: string } = {}) {
      const rec = await newApp({
        pan: extra.pan ?? hex(20000 + ++seq),
        aadhaar: extra.aadhaar ?? hex(30000 + seq),
      });
      await hiring.update(
        rec.id,
        {
          fullName: 'Pt. Ramesh Sharma',
          phoneEnc: 'v1:phone-envelope',
          phoneHash: 'phone-hash',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          dateOfBirth: '1985-04-12',
          gender: 'male',
          education: [{ degree: 'Shastri', institution: 'SSU', year: 2005 }],
          experienceYears: 12,
          specializations: ['griha-pravesh'],
          languages: ['hi'],
          travelOutsideCity: true,
          travelOutsideIndia: true,
          travelRadiusKm: 400,
          weeklyAvailability: [
            { weekday: 1, start: '06:00', end: '12:00' },
            { weekday: 6, start: '06:00', end: '24:00' },
          ],
          panEnc: 'v1:pan-envelope',
          panLast4: '234F',
        },
        ['draft'],
      );
      for (const kind of ['photo', 'aadhaar', 'pan'] as const) {
        await hiring.saveDocument({
          applicationId: rec.id,
          kind,
          storagePath: `applications/${rec.id}/${kind}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          maxPerMultiKind: 5,
          onlyStatuses: ['draft'],
        });
      }
      await sql`update hiring_documents set review = 'accepted' where application_id = ${rec.id}`;
      await sql`update hiring_applications set status = 'passed', submitted_at = now() where id = ${rec.id}`;
      return rec;
    }
    const input = (
      applicationId: string,
      actor: string,
      email = `pandit-${randomUUID()}@example.com`,
    ) => ({
      applicationId,
      firebaseUid: `fb-${randomUUID()}`,
      displayName: 'Pt. Ramesh Sharma',
      loginEmailEnc: `v1:enc-${email}`,
      loginEmailHash: `hash-${email}`,
      passwordBaselineAt: new Date('2026-09-01T10:00:00Z'),
      actorUserId: actor,
      audit: {
        ...audit('hiring.create_account', applicationId),
        after: { status: 'account_created' },
      },
    });

    it('creates the user, roles, pandit profile (trial_puja), documents, schedule, events and audit in one transaction', async () => {
      const actor = await newUser('creator');
      const app = await passedApplication();
      const inp = input(app.id, actor);
      const out = await hiring.createAccount(inp);
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.roles).toEqual(['customer', 'pandit']);

      const [u] = await sql<
        Record<string, unknown>[]
      >`select * from users where id = ${out.userId}`;
      expect(u).toMatchObject({
        firebase_uid: inp.firebaseUid,
        email_enc: inp.loginEmailEnc,
        email_hash: inp.loginEmailHash,
        phone_enc: 'v1:phone-envelope',
        phone_hash: 'phone-hash',
        phone_verified_at: null,
        must_change_password: true,
        display_name: 'Pt. Ramesh Sharma',
      });
      expect(new Date(u!.password_baseline_at as string)).toEqual(new Date('2026-09-01T10:00:00Z'));
      expect(
        (
          await sql<
            { role: string }[]
          >`select role from user_roles where user_id = ${out.userId} order by role`
        ).map((r) => r.role),
      ).toEqual(['customer', 'pandit']);

      const [p] = await sql<
        Record<string, unknown>[]
      >`select * from pandit_profiles where id = ${out.panditId}`;
      expect(p).toMatchObject({
        user_id: out.userId,
        status: 'trial_puja',
        is_online: false,
        full_name: 'Pt. Ramesh Sharma',
        experience_years: 12,
        // no map pin any more: the pandit sets the exact base location + radius later
        service_location: null,
        service_radius_km: null,
        travel_outside_city: true,
        travel_outside_india: true,
        travel_radius_km: 400,
        pan_enc: 'v1:pan-envelope',
        pan_last4: '234F',
        service_address_text: 'Varanasi, Uttar Pradesh',
      });
      expect(p!.pan_hash).toBe((await hiring.findById(app.id))!.panHash);
      expect(p!.aadhaar_hash).toBe((await hiring.findById(app.id))!.aadhaarHash);

      const docs = await sql<
        { kind: string; review: string; storage_path: string }[]
      >`select kind, review, storage_path from pandit_documents where pandit_id = ${out.panditId} order by kind`;
      expect(docs.map((d) => [d.kind, d.review])).toEqual([
        ['aadhaar', 'accepted'],
        ['pan', 'accepted'],
        ['photo', 'accepted'],
      ]);
      expect(docs[0]!.storage_path).toBe(`applications/${app.id}/aadhaar.jpg`);
      const weekly = await sql<
        { weekday: number; start_time: string; end_time: string }[]
      >`select weekday, start_time::text, end_time::text from pandit_weekly_availability where pandit_id = ${out.panditId} order by weekday`;
      expect(
        weekly.map((w) => [w.weekday, w.start_time.slice(0, 5), w.end_time.slice(0, 5)]),
      ).toEqual([
        [1, '06:00', '12:00'],
        [6, '06:00', '24:00'],
      ]);
      const [pe] = await sql<
        Record<string, unknown>[]
      >`select from_status, to_status, action, actor_user_id from pandit_status_events where pandit_id = ${out.panditId}`;
      expect(pe).toEqual({
        from_status: null,
        to_status: 'trial_puja',
        action: 'account_created',
        actor_user_id: actor,
      });
      const after = await hiring.findById(app.id);
      expect(after).toMatchObject({ status: 'account_created', userId: out.userId });
      expect((await hiring.listEvents(app.id))[0]).toMatchObject({
        fromStatus: 'passed',
        toStatus: 'account_created',
        action: 'create_account',
        actorUserId: actor,
      });
      const [a] = await sql<
        { after: { userId: string; panditId: string } }[]
      >`select after from admin_audit_log where action = 'hiring.create_account' and target_id = ${app.id}`;
      expect(a!.after).toMatchObject({ userId: out.userId, panditId: out.panditId });

      // the auth lookup sees the forced password change
      const auth = await users.findAuthUser(inp.firebaseUid);
      expect(auth).toMatchObject({
        id: out.userId,
        roles: ['customer', 'pandit'],
        mustChangePassword: true,
        phoneVerified: false,
      });
      const rec = await users.findById(out.userId);
      expect(rec).toMatchObject({ mustChangePassword: true });
      expect(rec!.passwordBaselineAt).toEqual(new Date('2026-09-01T10:00:00Z'));
      // and clearing it works
      expect((await users.clearMustChangePassword(out.userId))!.mustChangePassword).toBe(false);
      expect((await users.findAuthUser(inp.firebaseUid))!.mustChangePassword).toBe(false);
      expect(await users.clearMustChangePassword(randomUUID())).toBeNull();
    });

    it('is refused unless the application is `passed`, and nothing is written', async () => {
      const actor = await newUser('c2');
      const app = await newApp({ status: 'submitted' });
      const usersBefore = (await sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n;
      expect(await hiring.createAccount(input(app.id, actor))).toEqual({
        ok: false,
        reason: 'state_changed',
      });
      expect(await hiring.createAccount(input(randomUUID(), actor))).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect((await sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n).toBe(
        usersBefore,
      );
    });

    it('email_in_use and uid_in_use leave nothing behind', async () => {
      const actor = await newUser('c3');
      const app = await passedApplication();
      const taken = input(app.id, actor);
      await sql`insert into users (firebase_uid, email_hash) values (${`fb-${randomUUID()}`}, ${taken.loginEmailHash})`;
      expect(await hiring.createAccount(taken)).toEqual({ ok: false, reason: 'email_in_use' });
      const [existing] = await sql<
        { firebase_uid: string }[]
      >`select firebase_uid from users limit 1`;
      expect(
        await hiring.createAccount({
          ...input(app.id, actor),
          firebaseUid: existing!.firebase_uid,
        }),
      ).toEqual({ ok: false, reason: 'email_in_use' });
      expect((await hiring.findById(app.id))!.status).toBe('passed');
      expect(
        await sql`select 1 from pandit_profiles where full_name = 'Pt. Ramesh Sharma' and status = 'trial_puja' and user_id in (select id from users where email_hash = ${taken.loginEmailHash})`,
      ).toHaveLength(0);
    });

    it('a pandit already holding the PAN is duplicate_identity and the whole transaction rolls back', async () => {
      const actor = await newUser('c4');
      const pan = hex(40000 + ++seq);
      const aad = hex(41000 + seq);
      const holder = await newUser('holder');
      const app = await passedApplication({ pan, aadhaar: aad });
      await sql`insert into pandit_profiles (user_id, pan_hash) values (${holder}, ${pan})`;
      const usersBefore = (await sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n;
      expect(await hiring.createAccount(input(app.id, actor))).toEqual({
        ok: false,
        reason: 'duplicate_identity',
      });
      expect((await sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n).toBe(
        usersBefore,
      );
      expect((await hiring.findById(app.id))!.status).toBe('passed');
      expect(
        await sql`select 1 from hiring_status_events where application_id = ${app.id} and action = 'create_account'`,
      ).toHaveLength(0);
    });

    it('a failing audit insert rolls the whole conversion back', async () => {
      const app = await passedApplication();
      const usersBefore = (await sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n;
      await expect(hiring.createAccount(input(app.id, randomUUID()))).rejects.toBeDefined(); // actor FK fails
      expect((await sql<{ n: number }[]>`select count(*)::int as n from users`)[0]!.n).toBe(
        usersBefore,
      );
      expect((await hiring.findById(app.id))!.status).toBe('passed');
    });

    it('markPasswordIssued sets the flag and baseline with its audit row, or does nothing for an unknown user', async () => {
      const actor = await newUser('c5');
      const uid = await newUser('target');
      const baseline = new Date('2026-10-02T03:04:05Z');
      expect(
        await hiring.markPasswordIssued({
          userId: uid,
          baselineAt: baseline,
          actorUserId: actor,
          audit: audit('hiring.reset_password', uid),
        }),
      ).toBe(true);
      const rec = await users.findById(uid);
      expect(rec).toMatchObject({ mustChangePassword: true });
      expect(rec!.passwordBaselineAt).toEqual(baseline);
      expect(
        await sql`select 1 from admin_audit_log where action = 'hiring.reset_password' and target_id = ${uid}`,
      ).toHaveLength(1);
      const ghost = randomUUID();
      expect(
        await hiring.markPasswordIssued({
          userId: ghost,
          baselineAt: null,
          actorUserId: actor,
          audit: audit('hiring.reset_password', ghost),
        }),
      ).toBe(false);
      expect(await sql`select 1 from admin_audit_log where target_id = ${ghost}`).toHaveLength(0);
    });
  });
});

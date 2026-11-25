import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { DrizzlePanditsRepository } from '../src/modules/pandits/drizzle/drizzle-pandits.repository.js';
import { DrizzleTrainingRepository } from '../src/modules/pandits/drizzle/drizzle-training.repository.js';
import {
  DuplicateIdentityError,
  type TransitionInput,
} from '../src/modules/pandits/repositories/pandits.repository.js';
import { planTransition } from '../src/modules/pandits/verification-state-machine.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS. Exercises
 * the real Drizzle pandit repositories against a throwaway schema built from 0001 + 0005 (the
 * Storage bucket block of 0005 is cut out: it writes to the shared `storage` schema). Nothing is
 * ever written to `public`; the schema is dropped afterwards.
 */
const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (n: string) => readFileSync(resolve(dir, n), 'utf8');
const full0005 = read('0005_pandits.sql');
const marker = full0005.indexOf('-- Private Storage bucket for KYC documents');
const migration0005 = full0005.slice(0, full0005.lastIndexOf('-- ----', marker));

describe.skipIf(!url)('pandit repositories (real Postgres)', { timeout: 90_000 }, () => {
  const schemaName = `pr_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let pandits: DrizzlePanditsRepository;
  let training: DrizzleTrainingRepository;

  const newUser = async (): Promise<{ id: string; uid: string }> => {
    const uid = `fb-${randomUUID()}`;
    const [u] = await sql<
      { id: string }[]
    >`insert into users (firebase_uid) values (${uid}) returning id`;
    return { id: u!.id, uid };
  };
  const newPandit = async () => {
    const u = await newUser();
    const { record } = await pandits.create(u.id);
    return { user: u, id: record.id };
  };
  const audit = (action: string, targetId: string) => ({
    action,
    targetType: 'pandit',
    targetId,
    requestId: 'req-1',
    ip: '203.0.113.1',
    before: { status: 'x' },
    after: { status: 'y', email: 'leak@example.com' },
  });
  const transitionInput = (
    panditId: string,
    action: Parameters<typeof planTransition>[1],
    from: Parameters<typeof planTransition>[0],
    extra: Partial<TransitionInput> = {},
  ): TransitionInput => {
    const plan = planTransition(from, action);
    return {
      panditId,
      action,
      from,
      to: plan.to,
      effects: plan.effects,
      actorUserId: null,
      note: null,
      ...extra,
    };
  };
  const roles = async (userId: string) =>
    (await sql<{ role: string }[]>`select role from user_roles where user_id = ${userId}`).map(
      (r) => r.role,
    );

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
    await sql.unsafe(migration0005);
    // 0006 -> 0008 add the staff/hiring tables and the pandit travel columns the drizzle schema now maps.
    await sql.unsafe(read('0006_staff.sql'));
    await sql.unsafe(read('0007_hiring.sql'));
    await sql.unsafe(read('0008_hiring_travel.sql'));
    const db = { client: drizzle(sql, { schema }) } as unknown as DbService;
    pandits = new DrizzlePanditsRepository(db);
    training = new DrizzleTrainingRepository(db);
  });

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  describe('profiles', () => {
    it('create is idempotent and defaults to pending/offline', async () => {
      const u = await newUser();
      const a = await pandits.create(u.id);
      const b = await pandits.create(u.id);
      expect(a.created).toBe(true);
      expect(b.created).toBe(false);
      expect(b.record.id).toBe(a.record.id);
      expect(a.record).toMatchObject({
        status: 'pending',
        isOnline: false,
        education: [],
        specializations: [],
        serviceLatitude: null,
        serviceLongitude: null,
      });
      expect(await pandits.findByUserId(u.id)).toMatchObject({ id: a.record.id });
      expect(await pandits.findById(randomUUID())).toBeNull();
    });

    it('stores and reads back the service point, arrays, jsonb and dates', async () => {
      const { id } = await newPandit();
      const rec = await pandits.update(
        id,
        {
          fullName: 'Pt. Ramesh',
          dateOfBirth: '1985-04-12',
          gender: 'male',
          education: [{ degree: 'Shastri', institution: 'BHU', year: 2005 }],
          experienceYears: 0,
          specializations: ['havan', 'vivah'],
          languages: ['hi', 'sa'],
          serviceLocation: { latitude: 25.3176, longitude: 82.9739 },
          serviceRadiusKm: 15,
          serviceAddressText: 'Varanasi',
          panEnc: 'v1:a:b:c',
          panHash: 'pan-hash-1',
          panLast4: '234F',
          aadhaarHash: 'aad-hash-1',
        },
        ['pending'],
      );
      expect(rec).toMatchObject({
        fullName: 'Pt. Ramesh',
        dateOfBirth: '1985-04-12',
        experienceYears: 0,
        specializations: ['havan', 'vivah'],
        languages: ['hi', 'sa'],
        education: [{ degree: 'Shastri', institution: 'BHU', year: 2005 }],
        serviceRadiusKm: 15,
        panLast4: '234F',
      });
      expect(rec!.serviceLatitude).toBeCloseTo(25.3176, 6);
      expect(rec!.serviceLongitude).toBeCloseTo(82.9739, 6);
      const [row] = await sql<{ n: number }[]>`
        select count(*)::int as n from pandit_profiles
         where id = ${id} and st_dwithin(service_location, st_makepoint(82.98, 25.32)::geography, 2000)`;
      expect(row!.n).toBe(1);
    });

    it('clearing the service area (both null) is allowed; half of it is not', async () => {
      const { id } = await newPandit();
      await pandits.update(
        id,
        { serviceLocation: { latitude: 1, longitude: 2 }, serviceRadiusKm: 5 },
        ['pending'],
      );
      const cleared = await pandits.update(id, { serviceLocation: null, serviceRadiusKm: null }, [
        'pending',
      ]);
      expect(cleared).toMatchObject({
        serviceLatitude: null,
        serviceLongitude: null,
        serviceRadiusKm: null,
      });
      await expect(pandits.update(id, { serviceRadiusKm: 5 }, ['pending'])).rejects.toBeDefined();
    });

    it('only updates while the status is allowed (atomic guard)', async () => {
      const { id } = await newPandit();
      await sql`update pandit_profiles set status = 'documents_submitted' where id = ${id}`;
      expect(await pandits.update(id, { bio: 'x' }, ['pending'])).toBeNull();
      expect((await pandits.findById(id))!.bio).toBeNull();
      expect(
        await pandits.update(id, { bio: 'x' }, ['pending', 'documents_submitted']),
      ).toMatchObject({ bio: 'x' });
    });

    it('maps duplicate PAN / Aadhaar hashes to DuplicateIdentityError', async () => {
      const a = await newPandit();
      const b = await newPandit();
      await pandits.update(a.id, { panHash: 'dup-pan', aadhaarHash: 'dup-aad' }, ['pending']);
      await expect(pandits.update(b.id, { panHash: 'dup-pan' }, ['pending'])).rejects.toMatchObject(
        { field: 'pan' },
      );
      await expect(
        pandits.update(b.id, { aadhaarHash: 'dup-aad' }, ['pending']),
      ).rejects.toBeInstanceOf(DuplicateIdentityError);
      await expect(
        pandits.update(b.id, { aadhaarHash: 'dup-aad' }, ['pending']),
      ).rejects.toMatchObject({ field: 'aadhaar' });
    });

    it('setOnline is guarded by status = approved', async () => {
      const { id } = await newPandit();
      expect(await pandits.setOnline(id, true)).toBeNull();
      await sql`update pandit_profiles set status = 'approved' where id = ${id}`;
      expect(await pandits.setOnline(id, true)).toMatchObject({ isOnline: true });
      expect(await pandits.setOnline(id, false)).toMatchObject({ isOnline: false });
    });
  });

  describe('documents', () => {
    const save = (panditId: string, kind: 'photo' | 'education', extra = {}) =>
      pandits.saveDocument({
        panditId,
        kind,
        storagePath: `${panditId}/${kind}/${randomUUID()}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 100,
        maxPerMultiKind: 5,
        onlyStatuses: ['pending'],
        ...extra,
      });

    it('keeps one photo (replacing returns the old row) and caps multi kinds', async () => {
      const { id } = await newPandit();
      const first = await save(id, 'photo');
      expect(first).toMatchObject({ ok: true, replaced: null });
      const second = await save(id, 'photo');
      expect(second.ok && second.replaced?.id).toBe(first.ok && first.document.id);
      expect(await pandits.listDocuments(id)).toHaveLength(1);

      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await save(id, 'education');
        if (r.ok) ids.push(r.document.id);
      }
      expect(await save(id, 'education')).toEqual({ ok: false, reason: 'limit' });
      expect(await save(id, 'education', { replaceId: randomUUID() })).toEqual({
        ok: false,
        reason: 'replace_not_found',
      });
      const swap = await save(id, 'education', { replaceId: ids[0] });
      expect(swap.ok && swap.replaced?.id).toBe(ids[0]);
      expect((await pandits.listDocuments(id)).filter((d) => d.kind === 'education')).toHaveLength(
        5,
      );
    });

    it('is locked outside the allowed statuses and for unknown pandits', async () => {
      const { id } = await newPandit();
      await sql`update pandit_profiles set status = 'documents_submitted' where id = ${id}`;
      expect(await save(id, 'photo')).toEqual({ ok: false, reason: 'locked' });
      expect(await save(randomUUID(), 'photo')).toEqual({ ok: false, reason: 'not_found' });
      expect(await pandits.listDocuments(id)).toHaveLength(0);
    });

    it('removeDocument and findDocument are scoped to the pandit', async () => {
      const a = await newPandit();
      const b = await newPandit();
      const r = await save(a.id, 'photo');
      const docId = r.ok ? r.document.id : '';
      expect(await pandits.findDocument(b.id, docId)).toBeNull();
      expect(await pandits.removeDocument(b.id, docId, ['pending'])).toEqual({
        ok: false,
        reason: 'not_found',
      });
      await sql`update pandit_profiles set status = 'documents_submitted' where id = ${a.id}`;
      expect(await pandits.removeDocument(a.id, docId, ['pending'])).toEqual({
        ok: false,
        reason: 'locked',
      });
      await sql`update pandit_profiles set status = 'pending' where id = ${a.id}`;
      expect(await pandits.removeDocument(a.id, docId, ['pending'])).toMatchObject({ ok: true });
    });

    it('reviewDocument and its audit row commit together, or not at all', async () => {
      const { id } = await newPandit();
      const reviewer = await newUser();
      const r = await save(id, 'photo');
      const docId = r.ok ? r.document.id : '';
      const done = await pandits.reviewDocument({
        panditId: id,
        documentId: docId,
        review: 'rejected',
        note: 'Blurry',
        reviewerId: reviewer.id,
        audit: audit('pandit.document.review', docId),
      });
      expect(done).toMatchObject({ review: 'rejected', reviewNote: 'Blurry' });
      const [row] = await sql<{ after: { email: string }; n: number }[]>`
        select after, (select count(*)::int from admin_audit_log where target_id = ${docId}) as n
          from admin_audit_log where target_id = ${docId}`;
      expect(row!.n).toBe(1);
      expect(row!.after.email).toBe('[REDACTED]');

      // a failing audit insert (NOT NULL target_type) rolls the review back
      await expect(
        pandits.reviewDocument({
          panditId: id,
          documentId: docId,
          review: 'accepted',
          note: null,
          reviewerId: reviewer.id,
          audit: { ...audit('x', docId), targetType: null as unknown as string },
        }),
      ).rejects.toBeDefined();
      expect((await pandits.findDocument(id, docId))!.review).toBe('rejected');
      expect(
        await pandits.reviewDocument({
          panditId: randomUUID(),
          documentId: docId,
          review: 'accepted',
          note: null,
          reviewerId: reviewer.id,
          audit: audit('x', docId),
        }),
      ).toBeNull();
    });
  });

  describe('bank', () => {
    const data = {
      accountHolder: 'Ramesh',
      accountNumberEnc: 'v1:a:b:c',
      accountLast4: '9012',
      ifsc: 'SBIN0001234',
      bankName: null,
      status: 'unverified' as const,
      statusNote: null,
    };

    it('upserts one account per pandit and a re-save resets verification', async () => {
      const { id } = await newPandit();
      const reviewer = await newUser();
      const a = await pandits.saveBank(id, data, ['pending']);
      expect(a).toMatchObject({ accountLast4: '9012', status: 'unverified' });
      const verified = await pandits.setBankStatus({
        panditId: id,
        status: 'verified',
        note: null,
        actorId: reviewer.id,
        audit: audit('pandit.bank.status', id),
      });
      expect(verified!.status).toBe('verified');
      const again = await pandits.saveBank(id, { ...data, accountLast4: '7777' }, ['pending']);
      expect(again).toMatchObject({ accountLast4: '7777', status: 'unverified', id: a!.id });
      const [n] = await sql<
        { n: number }[]
      >`select count(*)::int as n from pandit_bank_accounts where pandit_id = ${id}`;
      expect(n!.n).toBe(1);
    });

    it('is locked after submission, and setBankStatus needs an account', async () => {
      const { id } = await newPandit();
      const reviewer = await newUser();
      expect(
        await pandits.setBankStatus({
          panditId: id,
          status: 'failed',
          note: null,
          actorId: reviewer.id,
          audit: audit('x', id),
        }),
      ).toBeNull();
      await sql`update pandit_profiles set status = 'documents_submitted' where id = ${id}`;
      expect(await pandits.saveBank(id, data, ['pending'])).toBeNull();
    });

    it('rejects a malformed IFSC at the database', async () => {
      const { id } = await newPandit();
      await expect(
        pandits.saveBank(id, { ...data, ifsc: 'bad' }, ['pending']),
      ).rejects.toBeDefined();
    });
  });

  describe('availability', () => {
    it('replaces the weekly schedule and round-trips HH:MM (including 24:00)', async () => {
      const { id } = await newPandit();
      await pandits.replaceWeekly(id, [
        { weekday: 3, start: '14:00', end: '24:00' },
        { weekday: 1, start: '06:30', end: '09:00' },
      ]);
      expect((await pandits.getAvailability(id)).weekly).toEqual([
        { weekday: 1, start: '06:30', end: '09:00' },
        { weekday: 3, start: '14:00', end: '24:00' },
      ]);
      await pandits.replaceWeekly(id, []);
      expect((await pandits.getAvailability(id)).weekly).toEqual([]);
    });

    it('rolls back a replace that violates a constraint', async () => {
      const { id } = await newPandit();
      await pandits.replaceWeekly(id, [{ weekday: 1, start: '06:00', end: '09:00' }]);
      await expect(
        pandits.replaceWeekly(id, [{ weekday: 2, start: '10:00', end: '09:00' }]),
      ).rejects.toBeDefined();
      expect((await pandits.getAvailability(id)).weekly).toEqual([
        { weekday: 1, start: '06:00', end: '09:00' },
      ]);
    });

    it('replaces blocked dates', async () => {
      const { id } = await newPandit();
      await pandits.replaceBlocked(id, [
        { date: '2030-02-02', reason: 'Wedding' },
        { date: '2030-01-01', reason: null },
      ]);
      expect((await pandits.getAvailability(id)).blocked).toEqual([
        { date: '2030-01-01', reason: null },
        { date: '2030-02-02', reason: 'Wedding' },
      ]);
      await pandits.replaceBlocked(id, []);
      expect((await pandits.getAvailability(id)).blocked).toEqual([]);
    });

    it('the available_pandits view lists approved + online pandits who are not blocked today', async () => {
      const a = await newPandit();
      const b = await newPandit();
      const c = await newPandit();
      for (const p of [a, b, c])
        await sql`update pandit_profiles set status = 'approved' where id = ${p.id}`;
      await pandits.setOnline(a.id, true);
      await pandits.setOnline(b.id, true);
      const [today] = await sql<
        { d: string }[]
      >`select ((now() at time zone 'Asia/Kolkata')::date)::text as d`;
      await pandits.replaceBlocked(b.id, [{ date: today!.d, reason: null }]);
      const rows = await sql<{ pandit_id: string }[]>`
        select pandit_id from available_pandits where pandit_id in (${a.id}, ${b.id}, ${c.id})`;
      expect(rows.map((r) => r.pandit_id)).toEqual([a.id]);
    });
  });

  describe('transition', () => {
    it('applies status, event, interview, role and audit in one transaction', async () => {
      const p = await newPandit();
      const reviewer = await newUser();
      // submit (no audit, actor = the pandit)
      const submitted = await pandits.transition(
        transitionInput(p.id, 'submit', 'pending', { reviewNote: null }),
      );
      expect(submitted).toMatchObject({ ok: true, roles: null, firebaseUid: p.user.uid });
      expect(submitted.ok && submitted.profile.submittedAt).toBeInstanceOf(Date);

      const when = new Date(Date.now() + 86_400_000);
      await pandits.transition(
        transitionInput(p.id, 'schedule_interview', 'documents_submitted', {
          actorUserId: reviewer.id,
          interview: {
            kind: 'schedule',
            scheduledAt: when,
            meetUrl: 'https://meet.google.com/a',
            note: null,
          },
          audit: audit('pandit.schedule_interview', p.id),
        }),
      );
      // re-schedule updates the single open interview
      const later = new Date(Date.now() + 3 * 86_400_000);
      await pandits.transition(
        transitionInput(p.id, 'schedule_interview', 'interview_scheduled', {
          actorUserId: reviewer.id,
          interview: {
            kind: 'schedule',
            scheduledAt: later,
            meetUrl: 'https://meet.google.com/b',
            note: 'moved',
          },
          audit: audit('pandit.schedule_interview', p.id),
        }),
      );
      let interviews = await pandits.listInterviews(p.id);
      expect(interviews).toHaveLength(1);
      expect(interviews[0]).toMatchObject({
        meetUrl: 'https://meet.google.com/b',
        outcome: 'scheduled',
        note: 'moved',
      });

      await pandits.transition(
        transitionInput(p.id, 'pass_interview', 'interview_scheduled', {
          actorUserId: reviewer.id,
          interview: { kind: 'close', outcome: 'passed', note: null },
          audit: audit('pandit.pass_interview', p.id),
        }),
      );
      interviews = await pandits.listInterviews(p.id);
      expect(interviews[0]!.outcome).toBe('passed');

      const approved = await pandits.transition(
        transitionInput(p.id, 'approve', 'trial_puja', {
          actorUserId: reviewer.id,
          reviewNote: null,
          audit: audit('pandit.approve', p.id),
        }),
      );
      expect(approved).toMatchObject({ ok: true, roles: expect.arrayContaining(['pandit']) });
      expect(await roles(p.user.id)).toContain('pandit');
      expect(approved.ok && approved.profile).toMatchObject({
        status: 'approved',
        isOnline: false,
      });
      expect(approved.ok && approved.profile.approvedAt).toBeInstanceOf(Date);

      await pandits.setOnline(p.id, true);
      const suspended = await pandits.transition(
        transitionInput(p.id, 'suspend', 'approved', {
          actorUserId: reviewer.id,
          note: 'Under review',
          audit: audit('pandit.suspend', p.id),
        }),
      );
      expect(suspended.ok && suspended.profile).toMatchObject({
        status: 'suspended',
        isOnline: false,
      });
      expect(await roles(p.user.id)).not.toContain('pandit');
      expect(await roles(p.user.id)).toEqual([]); // transition never touches `customer` (not granted here)

      const events = await pandits.listEvents(p.id);
      expect(events.map((e) => e.action)).toEqual([
        'suspend',
        'approve',
        'pass_interview',
        'schedule_interview',
        'schedule_interview',
        'submit',
      ]);
      expect(events.at(-1)!.actorUserId).toBeNull();
      const [a] = await sql<{ n: number }[]>`
        select count(*)::int as n from admin_audit_log where target_id = ${p.id}`;
      expect(a!.n).toBe(5);
    });

    it('state_changed when the status moved; not_found for an unknown id; nothing is written', async () => {
      const p = await newPandit();
      await sql`update pandit_profiles set status = 'rejected' where id = ${p.id}`;
      const res = await pandits.transition(transitionInput(p.id, 'submit', 'pending'));
      expect(res).toEqual({ ok: false, reason: 'state_changed' });
      expect((await pandits.listEvents(p.id)).length).toBe(0);
      expect(await pandits.transition(transitionInput(randomUUID(), 'submit', 'pending'))).toEqual({
        ok: false,
        reason: 'not_found',
      });
    });

    it('two concurrent approvals: exactly one wins', async () => {
      const p = await newPandit();
      await sql`update pandit_profiles set status = 'trial_puja' where id = ${p.id}`;
      const actor = await newUser();
      const run = () =>
        pandits.transition(
          transitionInput(p.id, 'approve', 'trial_puja', {
            actorUserId: actor.id,
            audit: audit('pandit.approve', p.id),
          }),
        );
      const results = await Promise.all([run(), run()]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'state_changed' }]);
      expect((await pandits.listEvents(p.id)).filter((e) => e.action === 'approve')).toHaveLength(
        1,
      );
    });

    it('a failing audit insert rolls back status, event and role together', async () => {
      const p = await newPandit();
      await sql`update pandit_profiles set status = 'trial_puja' where id = ${p.id}`;
      const actor = await newUser();
      await expect(
        pandits.transition(
          transitionInput(p.id, 'approve', 'trial_puja', {
            actorUserId: actor.id,
            audit: { ...audit('pandit.approve', p.id), targetType: null as unknown as string },
          }),
        ),
      ).rejects.toBeDefined();
      expect((await pandits.findById(p.id))!.status).toBe('trial_puja');
      expect(await pandits.listEvents(p.id)).toHaveLength(0);
      expect(await roles(p.user.id)).toEqual([]);
    });

    it('the online check constraint holds: only approved pandits can be online', async () => {
      const p = await newPandit();
      await expect(
        sql`update pandit_profiles set is_online = true where id = ${p.id}`,
      ).rejects.toBeDefined();
    });
  });

  describe('admin list and counts', () => {
    it('queue order is oldest-submitted first; newest view is newest-created first; cursors resume exactly', async () => {
      const marker = `Q${randomUUID().slice(0, 8)}`;
      const made: string[] = [];
      for (let i = 0; i < 5; i++) {
        const p = await newPandit();
        await pandits.update(p.id, { fullName: `${marker} ${i}` }, ['pending']);
        await sql`update pandit_profiles set status = 'documents_submitted', submitted_at = now() + (${i} || ' seconds')::interval where id = ${p.id}`;
        made.push(p.id);
      }
      const all: string[] = [];
      let after: { ts: string; id: string } | undefined;
      for (let guard = 0; guard < 5; guard++) {
        const rows = await pandits.adminList({
          status: 'documents_submitted',
          q: marker,
          order: 'submitted',
          after,
          limit: 2,
        });
        all.push(...rows.map((r) => r.record.id));
        if (rows.length < 2) break;
        const last = rows.at(-1)!;
        after = { ts: last.cursorTs, id: last.record.id };
      }
      expect(all).toEqual(made);

      const newest = await pandits.adminList({ q: marker, order: 'newest', limit: 10 });
      expect(newest.map((r) => r.record.id)).toEqual([...made].reverse());
    });

    it('name prefix search is case-insensitive and treats % and _ literally', async () => {
      const p = await newPandit();
      const q = await newPandit();
      await pandits.update(p.id, { fullName: '100% Pandit' }, ['pending']);
      await pandits.update(q.id, { fullName: '100x Pandit' }, ['pending']);
      const hit = await pandits.adminList({ q: '100%', order: 'newest', limit: 10 });
      expect(hit.map((r) => r.record.id)).toEqual([p.id]);
      expect(
        (await pandits.adminList({ q: '100% PAN', order: 'newest', limit: 10 })).map(
          (r) => r.record.id,
        ),
      ).toEqual([p.id]);
      expect(await pandits.adminList({ q: '_', order: 'newest', limit: 10 })).toEqual([]);
    });

    it('rows carry document counts, and counts() lists every status', async () => {
      const p = await newPandit();
      const reviewer = await newUser();
      const d1 = await pandits.saveDocument({
        panditId: p.id,
        kind: 'photo',
        storagePath: `${p.id}/a`,
        mimeType: 'image/png',
        sizeBytes: 10,
        maxPerMultiKind: 5,
        onlyStatuses: ['pending'],
      });
      await pandits.saveDocument({
        panditId: p.id,
        kind: 'pan',
        storagePath: `${p.id}/b`,
        mimeType: 'image/png',
        sizeBytes: 10,
        maxPerMultiKind: 5,
        onlyStatuses: ['pending'],
      });
      await pandits.reviewDocument({
        panditId: p.id,
        documentId: d1.ok ? d1.document.id : '',
        review: 'accepted',
        note: null,
        reviewerId: reviewer.id,
        audit: audit('x', p.id),
      });
      const [row] = await pandits.adminList({
        order: 'newest',
        limit: 1,
        q: undefined,
        status: 'pending',
        after: undefined,
      });
      expect(row!.documentsTotal).toBeGreaterThanOrEqual(0);
      const mine = (await pandits.adminList({ order: 'newest', limit: 200 })).find(
        (r) => r.record.id === p.id,
      )!;
      expect(mine).toMatchObject({ documentsTotal: 2, documentsAccepted: 1 });
      const counts = await pandits.counts();
      expect(Object.keys(counts)).toHaveLength(8);
      expect(counts.pending).toBeGreaterThan(0);
    });
  });

  describe('training', () => {
    const addModule = async (slug: string, quiz: unknown = null, active = true) => {
      const [m] = await sql<{ id: string }[]>`
        insert into training_modules (slug, title_en, video_url, quiz, active, position)
        values (${slug}, ${slug}, 'https://videos.example.com/x', ${quiz === null ? null : JSON.stringify(quiz)}::jsonb, ${active}, 1)
        returning id`;
      return m!.id;
    };

    it('lists active modules only, in position order, with the quiz jsonb', async () => {
      const quiz = [{ id: 'q1', text: { en: 'Q' }, options: [{ en: 'a' }], correctIndex: 0 }];
      const slug = `m-${randomUUID().slice(0, 6)}`;
      const id = await addModule(slug, quiz);
      await addModule(`${slug}-off`, null, false);
      const mods = await training.listModules();
      expect(mods.map((m) => m.slug)).toContain(slug);
      expect(mods.map((m) => m.slug)).not.toContain(`${slug}-off`);
      expect((await training.findModule(id))!.quiz).toEqual(quiz);
    });

    it('video completion is idempotent', async () => {
      const p = await newPandit();
      const m = await addModule(`v-${randomUUID().slice(0, 6)}`);
      const a = await training.markVideoComplete(p.id, m);
      const b = await training.markVideoComplete(p.id, m);
      expect(a.videoCompletedAt).toBeInstanceOf(Date);
      expect(b.videoCompletedAt!.getTime()).toBe(a.videoCompletedAt!.getTime());
    });

    it('quiz attempts: best score kept, pass sticks, hard cap of 10 even under concurrency', async () => {
      const p = await newPandit();
      const m = await addModule(`z-${randomUUID().slice(0, 6)}`);
      const first = await training.recordQuizAttempt(p.id, m, 40, 70, 10);
      expect(first).toMatchObject({
        ok: true,
        progress: { attempts: 1, bestScorePercent: 40, passedAt: null },
      });
      const pass = await training.recordQuizAttempt(p.id, m, 80, 70, 10);
      expect(pass.ok && pass.progress.passedAt).toBeInstanceOf(Date);
      const worse = await training.recordQuizAttempt(p.id, m, 10, 70, 10);
      expect(worse).toMatchObject({ ok: true, progress: { attempts: 3, bestScorePercent: 80 } });
      expect(worse.ok && worse.progress.passedAt).toBeInstanceOf(Date);

      // 15 parallel attempts: only 7 more fit under the cap of 10
      const burst = await Promise.all(
        Array.from({ length: 15 }, () => training.recordQuizAttempt(p.id, m, 0, 70, 10)),
      );
      expect(burst.filter((r) => r.ok)).toHaveLength(7);
      expect(burst.filter((r) => !r.ok)).toHaveLength(8);
      expect((await training.progressFor(p.id))[0]!.attempts).toBe(10);
    });

    it('policies: newest version per kind, idempotent acknowledgment keeps the first time', async () => {
      const p = await newPandit();
      const kind = 'privacy';
      await sql`delete from pandit_policy_acks`;
      await sql`delete from policies where kind = ${kind}`;
      const [v1] = await sql<
        { id: string }[]
      >`insert into policies (kind, version, title_en, body_en) values (${kind}, 1, 'v1', 'b') returning id`;
      const [v2] = await sql<
        { id: string }[]
      >`insert into policies (kind, version, title_en, body_en) values (${kind}, 2, 'v2', 'b') returning id`;
      const latest = (await training.listLatestPolicies()).filter((x) => x.kind === kind);
      expect(latest).toHaveLength(1);
      expect(latest[0]).toMatchObject({ id: v2!.id, version: 2 });
      expect(await training.findPolicy(v1!.id)).toMatchObject({ version: 1 });

      const t1 = await training.acknowledge(p.id, v2!.id, '203.0.113.5', 'UA-1');
      const t2 = await training.acknowledge(p.id, v2!.id, '198.51.100.1', 'UA-2');
      expect(t2.getTime()).toBe(t1.getTime());
      const [row] = await sql<{ ip_address: string; user_agent: string }[]>`
        select ip_address, user_agent from pandit_policy_acks where pandit_id = ${p.id}`;
      expect(row).toEqual({ ip_address: '203.0.113.5', user_agent: 'UA-1' });
      expect((await training.acks(p.id)).get(v2!.id)!.getTime()).toBe(t1.getTime());
    });
  });
});

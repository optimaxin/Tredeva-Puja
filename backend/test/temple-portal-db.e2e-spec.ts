import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { DrizzleTemplePortalRepository } from '../src/modules/temple-portal/drizzle/drizzle-temple-portal.repository.js';
import type {
  RequestRecord,
  TxAudit,
} from '../src/modules/temple-portal/repositories/temple-portal.repository.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres (with PostGIS, or, for a PGlite stand-in, with
 * TEST_DATABASE_NO_POSTGIS=1: `geography` columns become `text` and GiST indexes are skipped; nothing here touches them).
 * Builds a throwaway schema from 0001 + 0014 + 0015 + 0019 (with the few columns / stub tables of other migrations they need),
 * proves migration 0019 (constraints, the partial unique index, the immutability trigger, RLS, the pinned search_path, the
 * untouched staff_permissions check) and runs the REAL Drizzle temple-portal repository: the stats SQL with IST day
 * buckets (the same scenario and the same numbers as src/modules/temple-portal/temple-portal.spec.ts, which runs the
 * in-memory repository), keyset lists, filters, rosters, the request lifecycle with its row lock, the slot cancel, accounts.
 * NEVER point it at a database that holds real data.
 */
const url = process.env.TEST_DATABASE_URL;
const noPostgis = process.env.TEST_DATABASE_NO_POSTGIS === '1';
const dir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (n: string) => {
  const text = readFileSync(resolve(dir, n), 'utf8');
  return noPostgis
    ? text
        .replace(/geography\(Point,\s*4326\)/g, 'text')
        .replace(/create index[^;]*using gist[^;]*;/gi, '')
    : text;
};

const A_COMMISSION_BPS = 1000;
const RANGE = {
  start: new Date('2026-11-30T18:30:00Z'), // 2026-12-01 00:00 IST
  end: new Date('2026-12-07T18:30:00Z'), // 2026-12-08 00:00 IST (inclusive 7 Dec)
};
const NOW = new Date('2026-12-01T00:00:00Z');
const audit =
  (action: string): ((b: unknown, a: unknown) => TxAudit) =>
  (before, after) => ({
    action,
    targetType: 'test',
    targetId: 'x',
    requestId: null,
    ip: null,
    before,
    after,
  });

describe.skipIf(!url)('temple portal (real Postgres)', { timeout: 120_000 }, () => {
  const schemaName = `tp_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let repo: DrizzleTemplePortalRepository;
  let configVersion: number;
  let pujaTypeId: string;
  let seq = 0;

  beforeAll(async () => {
    admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
    if (!noPostgis) {
      await admin.unsafe('create extension if not exists postgis');
      await admin.unsafe('create extension if not exists pgcrypto');
    }
    await admin.unsafe(`create schema ${schemaName}`);
    sql = postgres(url as string, {
      max: 6,
      prepare: false,
      onnotice: () => undefined,
      connection: { search_path: `${schemaName},extensions,public` },
    });
    await sql.unsafe(read('0001_identity.sql'));
    // The users columns later migrations add (0004, 0007) that the repositories read and write.
    await sql.unsafe(
      `alter table users add column if not exists must_change_password boolean not null default false,
         add column if not exists password_baseline_at timestamptz,
         add column if not exists phone_verified_at timestamptz`,
    );
    // 0014 re-creates the staff permission check on this table; 0015 references the puja catalog.
    await sql.unsafe(`create table staff_permissions (user_id uuid, permission text)`);
    await sql.unsafe(`create table puja_types (id uuid primary key default gen_random_uuid())`);
    // The outbox table of 0010 (the repository enqueues jobs in the same transaction as its writes).
    const m0010 = read('0010_bookings.sql');
    const outboxStart = m0010.indexOf('create table if not exists outbox');
    const outboxEnd = m0010.indexOf('-- ---', outboxStart);
    await sql.unsafe(m0010.slice(outboxStart, outboxEnd));
    await sql.unsafe(read('0014_temples.sql'));
    await sql.unsafe(read('0015_temple_pujas.sql'));
    const staffBefore = await sql.unsafe(
      `select pg_get_constraintdef(oid) d from pg_constraint where conname = 'staff_permissions_permission_check'`,
    );
    await sql.unsafe(read('0019_temple_portal.sql'));
    const staffAfter = await sql.unsafe(
      `select pg_get_constraintdef(oid) d from pg_constraint where conname = 'staff_permissions_permission_check'`,
    );
    expect(staffAfter.map((r) => r['d'] as unknown)).toEqual(
      staffBefore.map((r) => r['d'] as unknown),
    );
    const db = { client: drizzle(sql, { schema }) } as unknown as DbService;
    repo = new DrizzleTemplePortalRepository(db);
    const [cfg] = await sql<
      { version: number }[]
    >`select version from chadawa_config where is_active`;
    configVersion = cfg!.version;
    const [pt] = await sql<{ id: string }[]>`insert into puja_types default values returning id`;
    pujaTypeId = pt!.id;
  }, 120_000);

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  }, 60_000);

  // ------------------------------------------------------------------------------------------------ seed helpers
  const user = async (name = 'u') => {
    const [u] = await sql<{ id: string }[]>`
      insert into users (firebase_uid, display_name) values (${`fb-${name}-${++seq}`}, ${name}) returning id`;
    return u!.id;
  };
  const temple = async (commissionBps = 0) => {
    const [t] = await sql<{ id: string; slug: string }[]>`
      insert into temples (slug, name, legal_name, city, state, commission_bps, status)
      values (${`temple-${++seq}`}, 'Kashi Temple', 'Kashi Temple Trust', 'Varanasi', 'Uttar Pradesh', ${commissionBps}, 'active')
      returning id, slug`;
    return t!;
  };
  const offering = async (templeId: string, slug: string, fixed: number | null) => {
    const [o] = await sql<{ id: string }[]>`
      insert into chadawa_offerings (temple_id, slug, name, name_hi, amount_paise, min_paise, max_paise, sort)
      values (${templeId}, ${slug}, ${slug === 'prasad' ? 'Prasad seva' : 'Daan'}, ${slug === 'prasad' ? 'प्रसाद सेवा' : 'दान'},
              ${fixed}, ${fixed ?? 10_000}, ${fixed ?? 10_000_000}, ${slug === 'prasad' ? 1 : 2})
      returning id`;
    return o!.id;
  };
  interface TxSeed {
    status: 'paid' | 'refunded' | 'created';
    offeringPaise: number;
    capturedAt: string | null;
    transferStatus: 'pending' | 'processed' | 'failed' | 'reversed';
    reversed?: number;
    devotee?: string;
    reference?: string;
  }
  const chadawaTx = async (
    t: { id: string; slug: string },
    offeringId: string,
    userId: string,
    s: TxSeed,
  ) => {
    const fee = Math.round(s.offeringPaise * 0.03);
    const n = ++seq;
    const [quote] = await sql<{ id: string }[]>`
      insert into chadawa_quotes (user_id, temple_id, offering_id, offering_paise, fee_paise, total_paise, config_version, expires_at)
      values (${userId}, ${t.id}, ${offeringId}, ${s.offeringPaise}, ${fee}, ${s.offeringPaise + fee}, ${configVersion}, now())
      returning id`;
    const reference = s.reference ?? `TC-${String(n).padStart(6, '0').replace(/0/g, 'A')}`;
    const paidish = s.status !== 'created';
    const [row] = await sql<{ id: string }[]>`
      insert into chadawa_transactions (reference, quote_id, user_id, temple_id, offering_id, temple_slug, temple_name, temple_legal_name,
        offering_name, devotee_name, sankalp_names, offering_paise, fee_paise, total_paise, status, provider, provider_order_id,
        provider_payment_id, transfer_account_id, transfer_paise, transfer_status, transfer_reversed_paise, captured_at, refunded_paise)
      values (${reference}, ${quote!.id}, ${userId}, ${t.id}, ${offeringId}, ${t.slug}, 'Kashi Temple', 'Kashi Temple Trust',
        'Prasad seva', ${s.devotee ?? 'Asha Verma'}, 'Asha and family', ${s.offeringPaise}, ${fee}, ${s.offeringPaise + fee}, ${s.status}, 'fake',
        ${`order_${n}`}, ${paidish ? `pay_${n}` : null}, 'acc_secret', ${s.offeringPaise}, ${s.transferStatus}, ${s.reversed ?? 0},
        ${s.capturedAt}, ${s.status === 'refunded' ? s.offeringPaise + fee : 0})
      returning id`;
    return { id: row!.id, reference };
  };
  const puja = async (templeId: string, price = 110_000) => {
    const [p] = await sql<{ id: string }[]>`
      insert into temple_pujas (temple_id, puja_type_id, name, name_hi, price_paise, viewing_modes, capacity)
      values (${templeId}, ${pujaTypeId}, 'Satyanarayan Katha', 'सत्यनारायण कथा', ${price}, array['live','in_person','recording'], 50)
      returning id`;
    return p!.id;
  };
  const newPujaType = async () =>
    (await sql<{ id: string }[]>`insert into puja_types default values returning id`)[0]!.id;
  const slot = async (
    pujaId: string,
    startsAt: string,
    capacity: number,
    status = 'open',
    booked = 0,
  ) => {
    const [s] = await sql<{ id: string }[]>`
      insert into temple_puja_slots (temple_puja_id, starts_at, ends_at, capacity, booked, status)
      values (${pujaId}, ${startsAt}, ${new Date(new Date(startsAt).getTime() + 2 * 3_600_000).toISOString()}, ${capacity}, ${booked}, ${status})
      returning id`;
    return s!.id;
  };
  interface BookingSeed {
    status: 'confirmed' | 'refunded' | 'held' | 'cancelled';
    capturedAt: string | null;
    commissionBps: number;
    devotee?: string;
  }
  const booking = async (
    t: { id: string; slug: string },
    pujaId: string,
    slotId: string,
    userId: string,
    s: BookingSeed,
  ) => {
    const n = ++seq;
    const commission = Math.round((110_000 * s.commissionBps) / 10_000);
    const reference = `TB-${String(n).padStart(6, '0').replace(/0/g, 'B')}`;
    const paid = s.capturedAt !== null;
    const [b] = await sql<{ id: string }[]>`
      insert into temple_puja_bookings (reference, user_id, temple_id, temple_puja_id, slot_id, viewing_mode, temple_slug, temple_name,
        temple_city, temple_legal_name, puja_name, devotee_name, sankalp_names, price_paise, commission_bps, commission_paise, status,
        hold_expires_at, provider, provider_order_id, provider_payment_id, transfer_account_id, transfer_paise, transfer_status,
        transfer_reversed_paise, captured_at, refunded_paise)
      values (${reference}, ${userId}, ${t.id}, ${pujaId}, ${slotId}, 'live', ${t.slug}, 'Kashi Temple', 'Varanasi', 'Kashi Temple Trust',
        'Satyanarayan Katha', ${s.devotee ?? 'Asha Verma'}, 'Asha Verma', 110000, ${s.commissionBps}, ${commission}, ${s.status},
        ${s.status === 'held' ? new Date(Date.now() + 900_000).toISOString() : null},
        ${paid ? 'fake' : null}, ${paid ? `order_b${n}` : null}, ${paid ? `pay_b${n}` : null}, ${paid ? 'acc_secret' : null},
        ${110_000 - commission}, ${s.status === 'refunded' ? 'reversed' : 'pending'}, ${s.status === 'refunded' ? 110_000 - commission : 0},
        ${s.capturedAt}, ${s.status === 'refunded' ? 110_000 : 0})
      returning id`;
    return { id: b!.id, reference };
  };

  /** The reference scenario of src/modules/temple-portal/temple-portal.spec.ts, as SQL rows. */
  async function scenario() {
    const A = await temple(A_COMMISSION_BPS);
    const B = await temple(0);
    const [u1, u2, u3] = [await user('u1'), await user('u2'), await user('u3')];
    const fixed = await offering(A.id, 'prasad', 50_100);
    const custom = await offering(A.id, 'daan', null);
    const bFixed = await offering(B.id, 'prasad', 50_100);
    const t1 = await chadawaTx(A, fixed, u1, {
      status: 'paid',
      offeringPaise: 50_100,
      capturedAt: '2026-12-01T18:29:00Z',
      transferStatus: 'processed',
    });
    const t2 = await chadawaTx(A, fixed, u1, {
      status: 'paid',
      offeringPaise: 50_100,
      capturedAt: '2026-12-01T18:30:00Z',
      transferStatus: 'pending',
    });
    const t3 = await chadawaTx(A, custom, u2, {
      status: 'paid',
      offeringPaise: 100_000,
      capturedAt: '2026-12-03T10:00:00Z',
      transferStatus: 'failed',
    });
    const t4 = await chadawaTx(A, fixed, u2, {
      status: 'refunded',
      offeringPaise: 50_100,
      capturedAt: '2026-12-04T10:00:00Z',
      transferStatus: 'reversed',
      reversed: 50_100,
    });
    const t5 = await chadawaTx(A, fixed, u1, {
      status: 'paid',
      offeringPaise: 50_100,
      capturedAt: '2026-11-30T18:29:00Z',
      transferStatus: 'processed',
    });
    const t6 = await chadawaTx(A, fixed, u1, {
      status: 'created',
      offeringPaise: 50_100,
      capturedAt: null,
      transferStatus: 'pending',
    });
    const tb = await chadawaTx(B, bFixed, u3, {
      status: 'paid',
      offeringPaise: 50_100,
      capturedAt: '2026-12-02T10:00:00Z',
      transferStatus: 'pending',
    });
    const pA = await puja(A.id);
    const pB = await puja(B.id);
    const s1 = await slot(pA, '2026-12-03T00:00:00Z', 50, 'open', 1);
    const s2 = await slot(pA, '2026-12-04T00:00:00Z', 30, 'cancelled');
    const s3 = await slot(pA, '2026-12-21T00:00:00Z', 50);
    const sb = await slot(pB, '2026-12-03T00:00:00Z', 50, 'open', 1);
    const b1 = await booking(A, pA, s1, u1, {
      status: 'confirmed',
      capturedAt: '2026-12-02T05:00:00Z',
      commissionBps: A_COMMISSION_BPS,
    });
    const b2 = await booking(A, pA, s1, u2, {
      status: 'refunded',
      capturedAt: '2026-12-03T05:00:00Z',
      commissionBps: A_COMMISSION_BPS,
    });
    const held = await booking(A, pA, s1, u3, {
      status: 'held',
      capturedAt: null,
      commissionBps: A_COMMISSION_BPS,
    });
    const bb = await booking(B, pB, sb, u3, {
      status: 'confirmed',
      capturedAt: '2026-12-02T05:00:00Z',
      commissionBps: 0,
    });
    return {
      A,
      B,
      u: { u1, u2, u3 },
      off: { fixed, custom, bFixed },
      t: { t1, t2, t3, t4, t5, t6, tb },
      pujas: { pA, pB },
      s: { s1, s2, s3, sb },
      b: { b1, b2, held, bb },
    };
  }

  // ------------------------------------------------------------------------------------------------ migration 0019
  describe('migration 0019', () => {
    // ON DELETE RESTRICT raises 23001 (restrict_violation) on PostgreSQL, 23503 on engines that treat it as NO ACTION.
    const fails = async (p: PromiseLike<unknown>, code: string) => {
      const codes = code === '23503' ? ['23503', '23001'] : [code];
      await expect(Promise.resolve(p)).rejects.toSatisfy((e: { code?: string }) =>
        codes.includes(e.code ?? ''),
      );
    };

    it('is idempotent and keeps the data', async () => {
      const u = await user();
      const t = await temple();
      await sql`insert into temple_users (user_id, temple_id, portal_role, display_name) values (${u}, ${t.id}, 'viewer', 'Keeper')`;
      await sql.unsafe(read('0019_temple_portal.sql'));
      const [r] = await sql`select count(*)::int n from temple_users where user_id = ${u}`;
      expect(r!['n']).toBe(1);
    });

    it('temple_users: one temple per user, role / status / name / disabled checks, restrict on delete', async () => {
      const [u, t1, t2] = [await user(), await temple(), await temple()];
      await sql`insert into temple_users (user_id, temple_id, portal_role, display_name) values (${u}, ${t1.id}, 'owner', 'A')`;
      await fails(
        sql`insert into temple_users (user_id, temple_id, portal_role, display_name) values (${u}, ${t2.id}, 'viewer', 'B')`,
        '23505',
      );
      const other = await user();
      await fails(
        sql`insert into temple_users (user_id, temple_id, portal_role, display_name) values (${other}, ${t1.id}, 'god', 'B')`,
        '23514',
      );
      await fails(
        sql`insert into temple_users (user_id, temple_id, portal_role, display_name, status) values (${other}, ${t1.id}, 'viewer', 'B', 'paused')`,
        '23514',
      );
      await fails(
        sql`insert into temple_users (user_id, temple_id, portal_role, display_name) values (${other}, ${t1.id}, 'viewer', '  ')`,
        '23514',
      );
      await fails(
        sql`insert into temple_users (user_id, temple_id, portal_role, display_name, status) values (${other}, ${t1.id}, 'viewer', 'B', 'disabled')`,
        '23514',
      );
      await fails(
        sql`insert into temple_users (user_id, temple_id, portal_role, display_name, disabled_at) values (${other}, ${t1.id}, 'viewer', 'B', now())`,
        '23514',
      );
      await fails(sql`delete from temples where id = ${t1.id}`, '23503');
      await fails(sql`delete from users where id = ${u}`, '23503');
    });

    it('temple_change_requests: kind / target / payload / reason / state checks', async () => {
      const [u, t] = [await user(), await temple()];
      const target = randomUUID();
      const ins = (o: Record<string, unknown> = {}) => {
        const v = {
          kind: 'puja_change_price',
          tt: 'temple_puja',
          tid: target,
          payload: { pricePaise: 125_000 },
          reason: 'Costs went up',
          status: 'pending',
          decidedAt: null,
          note: null,
          applied: null,
          ...o,
        };
        return sql`insert into temple_change_requests (temple_id, requested_by, kind, target_type, target_id, payload, reason, status, decided_at, decision_note, applied_at)
          values (${t.id}, ${u}, ${v.kind}, ${v.tt as string | null}, ${v.tid as string | null}, ${JSON.stringify(v.payload)}::jsonb, ${v.reason},
                  ${v.status}, ${v.decidedAt as string | null}, ${v.note as string | null}, ${v.applied as string | null})`;
      };
      await ins();
      const none = { tt: null, tid: null };
      await fails(ins({ kind: 'refund', ...none }), '23514');
      await fails(ins({ kind: 'slot_cancel', ...none }), '23514');
      await fails(ins({ kind: 'puja_create', tt: 'slot', tid: target }), '23514');
      await fails(ins({ kind: 'puja_change_price', tt: 'offering' }), '23514');
      await fails(ins({ kind: 'profile_change', ...none, payload: [1] }), '23514');
      await fails(
        ins({ kind: 'profile_change', ...none, payload: { d: 'x'.repeat(33_000) } }),
        '23514',
      );
      await fails(ins({ reason: 'ab', tid: randomUUID() }), '23514');
      await fails(
        ins({
          status: 'rejected',
          decidedAt: '2026-12-01T00:00:00Z',
          kind: 'profile_change',
          ...none,
        }),
        '23514',
      ); // no note
      await fails(
        ins({ decidedAt: '2026-12-01T00:00:00Z', kind: 'profile_change', ...none }),
        '23514',
      ); // pending but decided
      await fails(ins({ status: 'approved', kind: 'profile_change', ...none }), '23514'); // decided without a time
      await fails(
        ins({ applied: '2026-12-01T00:00:00Z', kind: 'profile_change', ...none }),
        '23514',
      ); // applied but pending
    });

    it('one pending request per (temple, kind, target); a decided one frees it; create-kinds collapse on the zero uuid', async () => {
      const [u, t, t2] = [await user(), await temple(), await temple()];
      const target = randomUUID();
      const ins = (
        templeId: string,
        kind: string,
        tt: string | null,
        tid: string | null,
        status = 'pending',
      ) =>
        sql`insert into temple_change_requests (temple_id, requested_by, kind, target_type, target_id, payload, reason, status, decided_at)
            values (${templeId}, ${u}, ${kind}, ${tt}, ${tid}, ${'{}'}::jsonb, 'a good reason', ${status}, ${status === 'pending' ? null : new Date().toISOString()})`;
      await ins(t.id, 'slot_cancel', 'slot', target);
      await fails(ins(t.id, 'slot_cancel', 'slot', target), '23505');
      await ins(t.id, 'slot_cancel', 'slot', randomUUID());
      await ins(t2.id, 'slot_cancel', 'slot', target);
      await ins(t.id, 'slot_cancel', 'slot', target, 'withdrawn');
      await ins(t.id, 'profile_change', null, null);
      await fails(ins(t.id, 'profile_change', null, null), '23505');
    });

    it('a request never changes what it asks for, and once decided never changes at all (trigger)', async () => {
      const [u, adminId, t] = [await user(), await user(), await temple()];
      const [r] = await sql<{ id: string }[]>`
        insert into temple_change_requests (temple_id, requested_by, kind, target_type, target_id, payload, reason)
        values (${t.id}, ${u}, 'puja_change_price', 'temple_puja', ${randomUUID()}, ${JSON.stringify({ pricePaise: 125_000 })}::jsonb, 'Costs went up') returning id`;
      await fails(
        sql`update temple_change_requests set payload = ${JSON.stringify({ pricePaise: 1 })}::jsonb where id = ${r!.id}`,
        '23514',
      );
      await fails(
        sql`update temple_change_requests set reason = 'something else' where id = ${r!.id}`,
        '23514',
      );
      await fails(
        sql`update temple_change_requests set kind = 'slot_cancel' where id = ${r!.id}`,
        '23514',
      );
      await sql`update temple_change_requests set status = 'approved', decided_by = ${adminId}, decided_at = now(), applied_at = now() where id = ${r!.id}`;
      await fails(
        sql`update temple_change_requests set decision_note = 'later' where id = ${r!.id}`,
        '23514',
      );
      await fails(
        sql`update temple_change_requests set status = 'rejected', decision_note = 'x' where id = ${r!.id}`,
        '23514',
      );
    });

    it('RLS is on with no policies, the new function pins its search_path, the stats index exists', async () => {
      const rls =
        await sql`select relname, relrowsecurity from pg_class where relname in ('temple_users','temple_change_requests') and relnamespace = (select oid from pg_namespace where nspname = current_schema())`;
      expect(rls).toHaveLength(2);
      expect(rls.every((r) => r['relrowsecurity'] === true)).toBe(true);
      const [pol] =
        await sql`select count(*)::int n from pg_policies where schemaname = current_schema() and tablename in ('temple_users','temple_change_requests')`;
      expect(pol!['n']).toBe(0);
      const [fn] =
        await sql`select proconfig from pg_proc where proname = 'temple_change_requests_guard' and pronamespace = (select oid from pg_namespace where nspname = current_schema())`;
      expect(JSON.stringify(fn!['proconfig'])).toContain('search_path=');
      const idx =
        await sql`select indexdef from pg_indexes where schemaname = current_schema() and indexname = 'chadawa_transactions_temple_captured_idx'`;
      expect(idx).toHaveLength(1);
      expect(idx[0]!['indexdef']).toMatch(/captured_at/);
    });
  });

  // ------------------------------------------------------------------------------------------------ stats
  describe('stats SQL (IST days, one temple only)', () => {
    it('the same numbers as the in-memory unit scenario', async () => {
      const w = await scenario();
      expect(await repo.chadawaStats(w.A.id, RANGE)).toEqual({
        receivedCount: 3,
        offeringPaise: 200_200,
        transferredPaise: 50_100,
        pendingTransferPaise: 50_100,
        failedTransferCount: 1,
        reversedPaise: 50_100,
        refundedCount: 1,
        refundedPaise: 50_100,
        uniqueDevotees: 2,
      });
      expect(await repo.pujaStats(w.A.id, RANGE)).toEqual({
        bookingsConfirmed: 1,
        grossPaise: 110_000,
        commissionPaise: 11_000,
        netPaise: 99_000,
        seatsSold: 1,
        seatsOffered: 50,
        cancelledCount: 1,
        refundedPaise: 110_000,
      });
      expect(await repo.upcomingStats(w.A.id, NOW)).toEqual({ slots: 2, seatsBooked: 1 });
      // temple B has its own numbers and nothing of A's
      expect(await repo.chadawaStats(w.B.id, RANGE)).toMatchObject({
        receivedCount: 1,
        offeringPaise: 50_100,
        uniqueDevotees: 1,
      });
      expect(await repo.pujaStats(w.B.id, RANGE)).toMatchObject({
        bookingsConfirmed: 1,
        commissionPaise: 0,
        netPaise: 110_000,
      });
      // an empty temple is all zeros
      const lone = await temple();
      expect(await repo.chadawaStats(lone.id, RANGE)).toMatchObject({
        receivedCount: 0,
        offeringPaise: 0,
        uniqueDevotees: 0,
      });
      expect(await repo.upcomingStats(lone.id, NOW)).toEqual({ slots: 0, seatsBooked: 0 });
    });

    it('the day turns at midnight IST (18:30 UTC): 23:59 IST and 00:00 IST fall on different days and in different ranges', async () => {
      const w = await scenario();
      const day = (d: string) => ({
        start: new Date(`${d}T00:00:00+05:30`),
        end: new Date(new Date(`${d}T00:00:00+05:30`).getTime() + 86_400_000),
      });
      expect((await repo.chadawaStats(w.A.id, day('2026-12-01'))).receivedCount).toBe(1);
      expect((await repo.chadawaStats(w.A.id, day('2026-12-02'))).receivedCount).toBe(1);
      const series = await repo.timeseries(w.A.id, 'chadawa_offering', 'day', RANGE);
      expect(series).toEqual([
        { bucket: '2026-12-01', value: 50_100 },
        { bucket: '2026-12-02', value: 50_100 },
        { bucket: '2026-12-03', value: 100_000 },
      ]);
    });

    it('time series: day, week (Monday start) and month buckets for every metric', async () => {
      const w = await scenario();
      expect(await repo.timeseries(w.A.id, 'chadawa_count', 'day', RANGE)).toEqual([
        { bucket: '2026-12-01', value: 1 },
        { bucket: '2026-12-02', value: 1 },
        { bucket: '2026-12-03', value: 1 },
      ]);
      expect(await repo.timeseries(w.A.id, 'chadawa_offering', 'week', RANGE)).toEqual([
        { bucket: '2026-11-30', value: 200_200 },
      ]);
      expect(await repo.timeseries(w.A.id, 'chadawa_offering', 'month', RANGE)).toEqual([
        { bucket: '2026-12-01', value: 200_200 },
      ]);
      expect(await repo.timeseries(w.A.id, 'puja_bookings', 'day', RANGE)).toEqual([
        { bucket: '2026-12-02', value: 1 },
      ]);
      expect(await repo.timeseries(w.A.id, 'puja_gross', 'day', RANGE)).toEqual([
        { bucket: '2026-12-02', value: 110_000 },
      ]);
      expect(await repo.timeseries(w.B.id, 'puja_gross', 'day', RANGE)).toEqual([
        { bucket: '2026-12-02', value: 110_000 },
      ]);
    });

    it('breakdowns per offering and per puja', async () => {
      const w = await scenario();
      expect(await repo.offeringBreakdown(w.A.id, RANGE)).toEqual([
        {
          offeringId: w.off.fixed,
          name: 'Prasad seva',
          nameHi: 'प्रसाद सेवा',
          isActive: true,
          count: 2,
          offeringPaise: 100_200,
        },
        {
          offeringId: w.off.custom,
          name: 'Daan',
          nameHi: 'दान',
          isActive: true,
          count: 1,
          offeringPaise: 100_000,
        },
      ]);
      expect(await repo.pujaBreakdown(w.A.id, RANGE)).toEqual([
        {
          templePujaId: w.pujas.pA,
          name: 'Satyanarayan Katha',
          nameHi: 'सत्यनारायण कथा',
          isActive: true,
          bookings: 1,
          grossPaise: 110_000,
          seatsSold: 1,
          seatsOffered: 50,
        },
      ]);
    });
  });

  // ------------------------------------------------------------------------------------------------ lists
  describe('lists', () => {
    it('chadawa: newest first, paid and refunded only, this temple only, no private columns, keyset paging with ties', async () => {
      const w = await scenario();
      const all = await repo.listChadawa(w.A.id, {}, undefined, 50);
      expect(all.map((r) => r.reference)).toEqual([
        w.t.t4.reference,
        w.t.t3.reference,
        w.t.t2.reference,
        w.t.t1.reference,
        w.t.t5.reference,
      ]);
      expect(Object.keys(all[0]!).sort()).toEqual(
        [
          'capturedAt',
          'createdAt',
          'devoteeName',
          'id',
          'offeringName',
          'offeringNameHi',
          'offeringPaise',
          'receiptNumber',
          'reference',
          'sankalpNames',
          'status',
          'transferReversedPaise',
          'transferStatus',
        ].sort(),
      );
      expect(JSON.stringify(all)).not.toMatch(/acc_secret|order_|pay_/);
      // filters
      expect(
        (await repo.listChadawa(w.A.id, { status: 'refunded' }, undefined, 50)).map((r) => r.id),
      ).toEqual([w.t.t4.id]);
      expect(
        (await repo.listChadawa(w.A.id, { transferStatus: 'failed' }, undefined, 50)).map(
          (r) => r.id,
        ),
      ).toEqual([w.t.t3.id]);
      expect(
        (await repo.listChadawa(w.A.id, { offeringId: w.off.custom }, undefined, 50)).map(
          (r) => r.id,
        ),
      ).toEqual([w.t.t3.id]);
      expect(
        (
          await repo.listChadawa(
            w.A.id,
            {
              range: {
                start: new Date('2026-12-01T18:30:00Z'),
                end: new Date('2026-12-03T18:30:00Z'),
              },
            },
            undefined,
            50,
          )
        ).map((r) => r.id),
      ).toEqual([w.t.t3.id, w.t.t2.id]);
      expect(
        (
          await repo.listChadawa(
            w.A.id,
            { q: w.t.t1.reference.slice(0, 5).toLowerCase() },
            undefined,
            50,
          )
        ).length,
      ).toBeGreaterThan(0);
      expect(await repo.countChadawa(w.A.id, {})).toBe(5);
      expect(await repo.countChadawa(w.B.id, {})).toBe(1);
      // search escapes LIKE wildcards: '%' matches nothing instead of everything
      expect(await repo.listChadawa(w.A.id, { q: '%' }, undefined, 50)).toEqual([]);
      expect(await repo.listChadawa(w.A.id, { q: '_' }, undefined, 50)).toEqual([]);
      expect(await repo.listChadawa(w.A.id, { q: 'asha' }, undefined, 50)).toHaveLength(5); // part of the devotee name, any case
      // detail
      expect((await repo.findChadawa(w.A.id, w.t.t1.id))!.reference).toBe(w.t.t1.reference);
      expect(await repo.findChadawa(w.A.id, w.t.tb.id)).toBeNull();
      expect(await repo.findChadawa(w.A.id, w.t.t6.id)).toBeNull(); // never paid
      // paging across identical instants
      const u = w.u.u1;
      const same = '2026-12-05T10:00:00Z';
      for (let i = 0; i < 5; i++)
        await chadawaTx(w.A, w.off.fixed, u, {
          status: 'paid',
          offeringPaise: 50_100,
          capturedAt: same,
          transferStatus: 'processed',
        });
      const seen: string[] = [];
      let after: { at: string; id: string } | undefined;
      for (let i = 0; i < 10; i++) {
        const page = await repo.listChadawa(w.A.id, {}, after, 3);
        seen.push(...page.map((p) => p.id));
        if (page.length < 3) break;
        const last = page[page.length - 1]!;
        after = { at: last.capturedAt.toISOString(), id: last.id };
      }
      expect(seen).toHaveLength(10);
      expect(new Set(seen).size).toBe(10);
    });

    it('chadawa receipt key: only for a paid / refunded offering of this temple that has a receipt', async () => {
      const w = await scenario();
      expect(await repo.findChadawaReceiptKey(w.A.id, w.t.t1.id)).toBeNull();
      await sql`insert into chadawa_receipts (transaction_id, number, storage_key) values (${w.t.t1.id}, 'TR/2026-27/000001', 'chadawa-receipts/x.pdf')`;
      await sql`insert into chadawa_receipts (transaction_id, number, storage_key) values (${w.t.tb.id}, 'TR/2026-27/000002', 'chadawa-receipts/y.pdf')`;
      expect(await repo.findChadawaReceiptKey(w.A.id, w.t.t1.id)).toEqual({
        storageKey: 'chadawa-receipts/x.pdf',
        number: 'TR/2026-27/000001',
      });
      expect(await repo.findChadawaReceiptKey(w.A.id, w.t.tb.id)).toBeNull();
      expect((await repo.findChadawa(w.A.id, w.t.t1.id))!.receiptNumber).toBe('TR/2026-27/000001');
    });

    it('bookings: captured only (no held), newest first, this temple only, filters and paging', async () => {
      const w = await scenario();
      const rows = await repo.listBookings(w.A.id, {}, undefined, 50);
      expect(rows.map((r) => r.reference)).toEqual([w.b.b2.reference, w.b.b1.reference]);
      expect(rows[1]).toMatchObject({
        pricePaise: 110_000,
        commissionPaise: 11_000,
        netPaise: 99_000,
        status: 'confirmed',
        viewingMode: 'live',
        pujaName: 'Satyanarayan Katha',
        transferStatus: 'pending',
      });
      expect(JSON.stringify(rows)).not.toMatch(/acc_secret|order_|pay_/);
      expect(
        (await repo.listBookings(w.A.id, { status: 'refunded' }, undefined, 50)).map((r) => r.id),
      ).toEqual([w.b.b2.id]);
      expect(await repo.listBookings(w.A.id, { slotId: w.s.s3 }, undefined, 50)).toEqual([]);
      expect(
        (await repo.listBookings(w.A.id, { pujaId: w.pujas.pA }, undefined, 1)).map((r) => r.id),
      ).toEqual([w.b.b2.id]);
      expect(
        (
          await repo.listBookings(
            w.A.id,
            {},
            { at: rows[0]!.capturedAt.toISOString(), id: rows[0]!.id },
            5,
          )
        ).map((r) => r.id),
      ).toEqual([w.b.b1.id]);
      expect(await repo.countBookings(w.A.id, {})).toBe(2);
      expect(await repo.countBookings(w.B.id, {})).toBe(1);
    });

    it('slots, roster, pujas with counts, pending refs', async () => {
      const w = await scenario();
      const range = {
        start: new Date('2026-12-01T00:00:00Z'),
        end: new Date('2027-02-01T00:00:00Z'),
      };
      const slots = await repo.listSlots(w.A.id, { range, limit: 50 });
      expect(slots.map((s) => s.id)).toEqual([w.s.s1, w.s.s2, w.s.s3]);
      expect(slots[0]).toMatchObject({
        pujaName: 'Satyanarayan Katha',
        pujaCapacity: 50,
        capacity: 50,
        booked: 1,
        status: 'open',
      });
      expect(
        (await repo.listSlots(w.A.id, { range, status: 'cancelled', limit: 50 })).map((s) => s.id),
      ).toEqual([w.s.s2]);
      expect((await repo.findSlot(w.A.id, w.s.s1))!.id).toBe(w.s.s1);
      expect(await repo.findSlot(w.A.id, w.s.sb)).toBeNull();
      expect((await repo.listRoster(w.A.id, w.s.s1, 50)).map((r) => r.reference)).toEqual([
        w.b.b1.reference,
      ]);
      expect(await repo.countRoster(w.A.id, w.s.s1)).toBe(1);
      expect(await repo.listRoster(w.A.id, w.s.sb, 50)).toEqual([]);
      const pujas = await repo.listPujasWithCounts(w.A.id, NOW);
      expect(pujas).toHaveLength(1);
      expect(pujas[0]).toMatchObject({
        id: w.pujas.pA,
        upcomingSlots: 2,
        viewingModes: ['live', 'in_person', 'recording'],
      });
    });
  });

  // ------------------------------------------------------------------------------------------------ requests
  describe('requests', () => {
    const file = async (templeId: string, userId: string, over: Record<string, unknown> = {}) =>
      repo.createRequest(
        {
          templeId,
          requestedBy: userId,
          kind: 'profile_change',
          targetType: null,
          targetId: null,
          payload: { description: 'x' },
          reason: 'Fresh text',
          ...over,
        } as never,
        20,
        audit('temple_portal.request.create'),
        (r) => [
          {
            topic: 'temple-portal.request-filed',
            payload: { requestId: r.id },
            dedupeKey: `filed:${r.id}`,
          },
        ],
      );

    it('creates a request with its audit row and outbox row in one transaction; duplicate and the 20 cap are refused', async () => {
      const w = await scenario();
      const first = await file(w.A.id, w.u.u1);
      expect(first.ok).toBe(true);
      expect(await file(w.A.id, w.u.u1)).toEqual({ ok: false, reason: 'duplicate' });
      const outboxRows = (
        await sql<
          { n: number }[]
        >`select count(*)::int n from outbox where topic = 'temple-portal.request-filed' and payload->>'requestId' = ${first.ok ? first.request.id : ''}`
      )[0]!.n;
      expect(outboxRows).toBe(1);
      const audits = (
        await sql<
          { n: number }[]
        >`select count(*)::int n from admin_audit_log where action = 'temple_portal.request.create' and actor_user_id = ${w.u.u1}`
      )[0]!.n;
      expect(audits).toBeGreaterThanOrEqual(1);
      // up to the cap of 20 pending, then refused; a different temple is unaffected
      for (let i = 0; i < 19; i++) {
        const r = await file(w.A.id, w.u.u1, {
          kind: 'slot_cancel',
          targetType: 'slot',
          targetId: randomUUID(),
          payload: {},
        });
        expect(r.ok).toBe(true);
      }
      expect(
        await file(w.A.id, w.u.u1, {
          kind: 'slot_cancel',
          targetType: 'slot',
          targetId: randomUUID(),
          payload: {},
        }),
      ).toEqual({ ok: false, reason: 'limit' });
      expect((await file(w.B.id, w.u.u3)).ok).toBe(true);
      // the cap is enforced under concurrency too
      const w2 = await scenario();
      const results = await Promise.all(
        Array.from({ length: 25 }, () =>
          file(w2.A.id, w2.u.u1, {
            kind: 'slot_cancel',
            targetType: 'slot',
            targetId: randomUUID(),
            payload: {},
          }),
        ),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(20);
      expect(results.filter((r) => !r.ok && r.reason === 'limit')).toHaveLength(5);
    });

    it('reads: findRequest scoped by temple, list filters, oldest-first queue, names joined', async () => {
      const w = await scenario();
      await sql`insert into temple_users (user_id, temple_id, portal_role, display_name) values (${w.u.u1}, ${w.A.id}, 'manager', 'Pt. Office')`;
      const a = await file(w.A.id, w.u.u1);
      const b = await file(w.B.id, w.u.u3);
      if (!a.ok || !b.ok) throw new Error('setup');
      const row = await repo.findRequest(w.A.id, a.request.id);
      expect(row).toMatchObject({
        id: a.request.id,
        templeName: 'Kashi Temple',
        requestedByName: 'Pt. Office',
        decidedByName: null,
        status: 'pending',
      });
      expect(await repo.findRequest(w.A.id, b.request.id)).toBeNull();
      expect((await repo.findRequest(null, b.request.id))!.id).toBe(b.request.id);
      expect((await repo.listRequests({ templeId: w.A.id, limit: 10 })).map((r) => r.id)).toEqual([
        a.request.id,
      ]);
      const queue = await repo.listRequests({ status: 'pending', oldestFirst: true, limit: 500 });
      const times = queue.map((r) => r.createdAt.getTime());
      expect([...times].sort((x, y) => x - y)).toEqual(times);
      expect((await repo.listPendingRefs(w.A.id)).map((p) => p.id)).toEqual([a.request.id]);
    });

    it("withdraw / reject are guarded and write their audit rows; an unknown or another temple's request is not found", async () => {
      const w = await scenario();
      const adminId = await user('admin');
      const a = await file(w.A.id, w.u.u1);
      if (!a.ok) throw new Error('setup');
      const now = new Date();
      expect(
        await repo.withdrawRequest(w.B.id, a.request.id, {
          byUserId: w.u.u3,
          now,
          audit: audit('temple_portal.request.withdraw'),
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
      const out = await repo.withdrawRequest(w.A.id, a.request.id, {
        byUserId: w.u.u1,
        now,
        audit: audit('temple_portal.request.withdraw'),
      });
      expect(out.ok && out.request.status).toBe('withdrawn');
      expect(
        await repo.withdrawRequest(w.A.id, a.request.id, {
          byUserId: w.u.u1,
          now,
          audit: audit('x'),
        }),
      ).toMatchObject({ ok: false, reason: 'not_pending', status: 'withdrawn' });
      const b = await file(w.A.id, w.u.u1);
      if (!b.ok) throw new Error('setup');
      const rej = await repo.rejectRequest(b.request.id, {
        decidedBy: adminId,
        note: 'Not now',
        now,
        audit: audit('temple_portal.request.reject'),
        outbox: (r) => [
          {
            topic: 'temple-portal.request-decided',
            payload: { requestId: r.id },
            dedupeKey: `decided:${r.id}`,
          },
        ],
      });
      expect(rej.ok && rej.request).toMatchObject({
        status: 'rejected',
        decisionNote: 'Not now',
        decidedByName: 'admin',
      });
      expect(
        await repo.rejectRequest(b.request.id, {
          decidedBy: adminId,
          note: 'Again',
          now,
          audit: audit('x'),
          outbox: () => [],
        }),
      ).toMatchObject({ ok: false, reason: 'not_pending' });
      expect(
        await repo.rejectRequest(randomUUID(), {
          decidedBy: adminId,
          note: 'x',
          now,
          audit: audit('x'),
          outbox: () => [],
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
    });

    it('approve: apply runs under the row lock; a throw leaves the request untouched; two approvals apply once', async () => {
      const w = await scenario();
      const adminId = await user('admin');
      const a = await file(w.A.id, w.u.u1);
      if (!a.ok) throw new Error('setup');
      const now = new Date();
      const applied: string[] = [];
      const input = (apply: (r: RequestRecord) => Promise<void>) => ({
        decidedBy: adminId,
        note: null,
        now,
        apply,
        audit: audit('temple_portal.request.approve') as never,
        outbox: (r: RequestRecord) => [
          {
            topic: 'temple-portal.request-decided',
            payload: { requestId: r.id },
            dedupeKey: `decided:${r.id}`,
          },
        ],
      });
      // a failing apply: nothing is decided, no audit, no outbox
      await expect(
        repo.approveRequest(
          a.request.id,
          input(() => Promise.reject(new Error('does not apply'))),
        ),
      ).rejects.toThrow('does not apply');
      expect(await repo.findRequest(null, a.request.id)).toMatchObject({
        status: 'pending',
        appliedAt: null,
        decidedAt: null,
      });
      const noRows = (
        await sql<
          { n: number }[]
        >`select count(*)::int n from outbox where dedupe_key = ${`decided:${a.request.id}`}`
      )[0]!.n;
      expect(noRows).toBe(0);
      // the apply sees the pending row; once it succeeded the request is approved and applied
      const ok = await repo.approveRequest(
        a.request.id,
        input((r) => Promise.resolve(void applied.push(r.id))),
      );
      expect(ok.ok && ok.request).toMatchObject({ status: 'approved', decidedBy: adminId });
      expect(ok.ok && ok.request.appliedAt).not.toBeNull();
      expect(applied).toEqual([a.request.id]);
      expect(
        await repo.approveRequest(
          a.request.id,
          input(() => Promise.resolve(void applied.push('again'))),
        ),
      ).toMatchObject({ ok: false, reason: 'not_pending', status: 'approved' });
      expect(applied).toEqual([a.request.id]);
      // concurrent approvals: one applies, the others find it decided
      const b = await file(w.A.id, w.u.u1, {
        kind: 'puja_change_price',
        targetType: 'temple_puja',
        targetId: w.pujas.pA,
        payload: { pricePaise: 125_000 },
      });
      if (!b.ok) throw new Error('setup');
      const runs: string[] = [];
      const results = await Promise.all(
        [1, 2, 3].map((i) =>
          repo.approveRequest(
            b.request.id,
            input(async () => {
              runs.push(`run${i}`);
              await new Promise((r) => setTimeout(r, 30));
            }),
          ),
        ),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toHaveLength(2);
      expect(runs).toHaveLength(1);
    });

    it('cancelSlot: guarded, scoped to the temple, audited, queues the refund jobs in the same transaction', async () => {
      const w = await scenario();
      const now = NOW;
      const outbox = [
        {
          topic: 'temple-portal.slot-cancel-refund',
          payload: { slotId: w.s.s1 },
          dedupeKey: `cancel:${w.s.s1}:1`,
        },
      ];
      const slotAudit = audit('temple_portal.slot.cancel') as never;
      expect(
        await repo.cancelSlot(w.s.sb, {
          templeId: w.A.id,
          actorId: w.u.u1,
          now,
          audit: slotAudit,
          outbox,
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect(
        await repo.cancelSlot(w.s.s2, {
          templeId: w.A.id,
          actorId: w.u.u1,
          now,
          audit: slotAudit,
          outbox,
        }),
      ).toEqual({ ok: false, reason: 'already_cancelled' });
      expect(
        await repo.cancelSlot(w.s.s1, {
          templeId: w.A.id,
          actorId: w.u.u1,
          now: new Date('2026-12-03T01:00:00Z'),
          audit: slotAudit,
          outbox,
        }),
      ).toEqual({ ok: false, reason: 'past' });
      const done = await repo.cancelSlot(w.s.s1, {
        templeId: w.A.id,
        actorId: w.u.u1,
        now,
        audit: slotAudit,
        outbox,
      });
      expect(done).toMatchObject({ ok: true, confirmedBookings: 1 });
      expect(
        (await sql`select status from temple_puja_slots where id = ${w.s.s1}`)[0]!['status'],
      ).toBe('cancelled');
      expect(
        (await sql`select status from temple_puja_slots where id = ${w.s.sb}`)[0]!['status'],
      ).toBe('open');
      expect(
        (
          await sql`select count(*)::int n from outbox where dedupe_key = ${`cancel:${w.s.s1}:1`}`
        )[0]!['n'],
      ).toBe(1);
      expect(await repo.listConfirmedBookingIds(w.s.s1, 10)).toEqual([w.b.b1.id]);
      expect(
        await repo.cancelSlot(w.s.s1, {
          templeId: w.A.id,
          actorId: w.u.u1,
          now,
          audit: slotAudit,
          outbox,
        }),
      ).toEqual({ ok: false, reason: 'already_cancelled' });
      void newPujaType;
    });
  });

  // ------------------------------------------------------------------------------------------------ accounts
  describe('accounts', () => {
    const create = (templeId: string, over: Record<string, unknown> = {}) =>
      repo.createAccount({
        templeId,
        firebaseUid: `fb-new-${++seq}`,
        displayName: 'Trust Office',
        portalRole: 'manager',
        loginEmailEnc: 'v1:enc',
        loginEmailHash: `hash-${seq}`,
        passwordBaselineAt: new Date('2026-12-01T00:00:00Z'),
        actorUserId: adminIdPromise,
        audit: audit('temple_portal.user.issue')(null, { templeId }),
        ...over,
      } as never);
    let adminIdPromise: string;
    beforeAll(async () => {
      adminIdPromise = await user('issuer');
    }, 60_000);

    it('creates the user (forced password change), the two roles and the membership in one transaction', async () => {
      const t = await temple();
      const out = await create(t.id);
      if (!out.ok) throw new Error('setup');
      const [u] =
        await sql`select must_change_password, password_baseline_at, email_hash from users where id = ${out.userId}`;
      expect(u).toMatchObject({ must_change_password: true });
      const roles =
        await sql`select role from user_roles where user_id = ${out.userId} order by role`;
      expect(roles.map((r) => r['role'] as unknown)).toEqual(['customer', 'temple_admin']);
      const scope = await repo.findScope(out.userId);
      expect(scope).toMatchObject({
        userId: out.userId,
        templeId: t.id,
        portalRole: 'manager',
        status: 'active',
        templeStatus: 'active',
        displayName: 'Trust Office',
        createdBy: adminIdPromise,
      });
      const audits =
        await sql`select target_id, actor_user_id from admin_audit_log where action = 'temple_portal.user.issue' and target_id = ${out.userId}`;
      expect(audits).toHaveLength(1);
      // refusals leave nothing behind
      expect(
        await create(t.id, {
          loginEmailHash: (await sql`select email_hash h from users where id = ${out.userId}`)[0]![
            'h'
          ],
        }),
      ).toEqual({ ok: false, reason: 'email_in_use' });
      expect(await create(randomUUID())).toEqual({ ok: false, reason: 'temple_not_found' });
      expect(
        (await sql`select count(*)::int n from temple_users where temple_id = ${t.id}`)[0]!['n'],
      ).toBe(1);
    });

    it('findScope reads the temple status in the same query; membership writes, last-seen throttle, password reissue', async () => {
      const t = await temple();
      const a = await create(t.id);
      if (!a.ok) throw new Error('setup');
      await sql`update temples set status = 'suspended' where id = ${t.id}`;
      expect((await repo.findScope(a.userId))!.templeStatus).toBe('suspended');
      expect(await repo.findScope(randomUUID())).toBeNull();
      const t0 = new Date('2026-12-01T10:00:00Z');
      await repo.touchLastSeen(a.userId, t0, new Date(t0.getTime() - 300_000));
      expect((await repo.findScope(a.userId))!.lastSeenAt).toEqual(t0);
      await repo.touchLastSeen(
        a.userId,
        new Date(t0.getTime() + 60_000),
        new Date(t0.getTime() - 240_000),
      );
      expect((await repo.findScope(a.userId))!.lastSeenAt).toEqual(t0); // within the throttle window: untouched
      const upd = await repo.updateMember(
        t.id,
        a.userId,
        { portalRole: 'viewer', displayName: 'Office (view)' },
        adminIdPromise,
        audit('temple_portal.user.update'),
      );
      expect(upd).toMatchObject({ portalRole: 'viewer', displayName: 'Office (view)' });
      expect(
        (await sql`select display_name from users where id = ${a.userId}`)[0]!['display_name'],
      ).toBe('Office (view)');
      expect(
        await repo.updateMember(
          randomUUID(),
          a.userId,
          { portalRole: 'owner' },
          adminIdPromise,
          audit('x') as never,
        ),
      ).toBeNull();
      const off = await repo.setMemberStatus(
        t.id,
        a.userId,
        'disabled',
        adminIdPromise,
        t0,
        audit('temple_portal.user.disable'),
      );
      expect(off).toMatchObject({ status: 'disabled', disabledAt: t0 });
      const on = await repo.setMemberStatus(
        t.id,
        a.userId,
        'active',
        adminIdPromise,
        t0,
        audit('temple_portal.user.enable'),
      );
      expect(on).toMatchObject({ status: 'active', disabledAt: null });
      await sql`update users set must_change_password = false where id = ${a.userId}`;
      expect(
        await repo.markPasswordIssued({
          userId: a.userId,
          baselineAt: t0,
          actorUserId: adminIdPromise,
          audit: audit('temple_portal.user.reset_password')(null, {}),
        }),
      ).toBe(true);
      expect(
        (await sql`select must_change_password from users where id = ${a.userId}`)[0]![
          'must_change_password'
        ],
      ).toBe(true);
      expect(
        await repo.markPasswordIssued({
          userId: randomUUID(),
          baselineAt: null,
          actorUserId: adminIdPromise,
          audit: audit('x')(null, {}),
        }),
      ).toBe(false);
      const list = await repo.listMembers(t.id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        userId: a.userId,
        mustChangePassword: true,
        loginEmailEnc: 'v1:enc',
      });
      expect(await repo.findMember(randomUUID(), a.userId)).toBeNull();
    });
  });
});

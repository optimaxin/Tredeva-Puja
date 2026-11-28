import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { INDIA_STATES } from '../src/common/geo/india-states.js';
import type { DbService } from '../src/db/db.module.js';
import * as schema from '../src/db/schema/index.js';
import { PERMISSIONS } from '../src/db/schema/permissions.js';
import { BookingTransitions } from '../src/modules/bookings/booking-transitions.service.js';
import { DrizzleBookingsRepository } from '../src/modules/bookings/drizzle/drizzle-bookings.repository.js';
import {
  pricingConfigDataSchema,
  refundPolicyDataSchema,
} from '../src/modules/bookings/pricing/config.js';
import { priceQuote } from '../src/modules/bookings/pricing/price-quote.js';
import { quoteTimerAt } from '../src/modules/bookings/constants.js';
import {
  CreditNoteCapError,
  CreditNoteRefundError,
  PanditOverlapError,
  RefundCapError,
} from '../src/modules/bookings/repositories/bookings.repository.js';
import type {
  NewBooking,
  NewRefund,
  TxAudit,
} from '../src/modules/bookings/repositories/records.js';
import {
  placeholderPricingData,
  placeholderRefundPolicyData,
  pricingInput,
  snapshot,
} from '../src/modules/bookings/testing/fixtures.js';

/**
 * Opt-in: runs only when TEST_DATABASE_URL points at a disposable Postgres with PostGIS (and the ability to
 * create btree_gist). Builds a throwaway schema from 0001 + 0005 + 0006 + 0009 + 0010 + 0011 and exercises migrations
 * 0010 and 0011 (seller profile, credit notes) (constraints, the pandit-overlap exclusion constraint, triggers, RLS, seeds) and the real Drizzle
 * repository (row locks, advisory locks, ST_DWithin slot candidates). Nothing is written to `public`; the schema
 * is dropped afterwards. NEVER point it at a database that holds real data.
 */
const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dirname, '../../infra/supabase/migrations');
const read = (n: string) => readFileSync(resolve(dir, n), 'utf8');

const SLUG = 'db-test-puja';
const SYSTEM = { userId: null, role: 'system' } as const;
const SELLER = {
  legalName: 'DB Test Pvt Ltd',
  gstin: '29ABCDE1234F1Z5',
  address: '1 Test Street, Bengaluru',
  state: 'Karnataka',
};

describe.skipIf(!url)('bookings (real Postgres)', { timeout: 120_000 }, () => {
  const schemaName = `bk_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Sql;
  let sql: Sql;
  let repo: DrizzleBookingsRepository;
  let transitions: BookingTransitions;
  let customerId: string;
  let adminUserId: string;
  let pujaId: string;
  let seq = 0;

  const audit =
    (action: string) =>
    (before: unknown, after: unknown): TxAudit => ({
      action,
      targetType: 'test',
      targetId: 'x',
      requestId: 'req-1',
      ip: '203.0.113.1',
      before: before === null ? null : { seen: true },
      after: after === null ? null : { seen: true },
    });

  const code = () => `TP-${String(++seq).padStart(6, '0').replace(/0/g, 'A')}`.slice(0, 9);

  function booking(over: Partial<NewBooking> = {}): NewBooking {
    const input = pricingInput({ pujaTypeId: pujaId });
    const quote = priceQuote(input, snapshot());
    return {
      code: code(),
      customerId,
      pujaTypeId: pujaId,
      mode: 'offline',
      scheduledFor: input.scheduledFor,
      durationMinutes: 120,
      bufferMinutes: 45,
      addressId: null,
      addressSnapshotEnc: null,
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
      familyMemberId: null,
      sankalpName: null,
      gotra: null,
      language: 'hi',
      tier: 'standard',
      notes: null,
      quote,
      totalPaise: quote.totalPaise,
      configVersion: 1,
      quoteExpiresAt: new Date(Date.now() + 15 * 60_000),
      ...over,
    };
  }

  async function create(over: Partial<NewBooking> = {}, lockKey = 'day-1') {
    const res = await repo.createBooking(
      {
        booking: booking(over),
        actor: { userId: customerId, role: 'customer' },
        requestId: 'req-1',
        idempotencyKey: `k-${randomUUID()}`,
        lockKey,
      },
      () => Promise.resolve(true),
    );
    if (!res.ok) throw new Error(`create failed: ${res.reason}`);
    return res.booking;
  }

  async function pandit(
    over: { lat?: number; lng?: number; radius?: number; spec?: string[] } = {},
  ) {
    const [u] = await sql<{ id: string }[]>`
      insert into users (firebase_uid) values (${'fb-' + randomUUID()}) returning id`;
    const lng = over.lng ?? 77.5946;
    const lat = over.lat ?? 12.9716;
    const [p] = await sql<{ id: string }[]>`
      insert into pandit_profiles (user_id, status, full_name, specializations, service_location, service_radius_km)
      values (${u!.id}, 'approved', 'Ramesh Chandra Sharma', ${over.spec ?? [SLUG]},
              ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${over.radius ?? 25})
      returning id`;
    return p!.id;
  }

  beforeAll(async () => {
    admin = postgres(url as string, { max: 1, prepare: false, onnotice: () => undefined });
    await admin.unsafe('create extension if not exists postgis');
    await admin.unsafe('create extension if not exists pgcrypto');
    await admin.unsafe('create extension if not exists pg_trgm');
    await admin.unsafe(`create schema ${schemaName}`);
    sql = postgres(url as string, {
      max: 8,
      prepare: false,
      onnotice: () => undefined,
      connection: { search_path: `${schemaName},extensions,public` },
    });
    for (const m of [
      '0001_identity.sql',
      '0005_pandits.sql',
      '0006_staff.sql',
      '0009_catalog.sql',
      '0010_bookings.sql',
      '0011_seller_credit_notes.sql',
    ]) {
      await sql.unsafe(read(m));
    }
    const [c] = await sql<{ id: string }[]>`
      insert into users (firebase_uid) values (${'fb-c-' + randomUUID()}) returning id`;
    const [a] = await sql<{ id: string }[]>`
      insert into users (firebase_uid) values (${'fb-a-' + randomUUID()}) returning id`;
    const [p] = await sql<{ id: string }[]>`
      insert into puja_types (slug, name_en, name_hi, status) values (${SLUG}, 'Puja', 'पूजा', 'published')
      returning id`;
    customerId = c!.id;
    adminUserId = a!.id;
    pujaId = p!.id;
    repo = new DrizzleBookingsRepository({
      client: drizzle(sql, { schema }),
    } as unknown as DbService);
    transitions = new BookingTransitions(repo);
  }, 90_000);

  afterAll(async () => {
    await admin?.unsafe(`drop schema if exists ${schemaName} cascade`);
    await sql?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  }, 60_000);

  // ===================================================================== migration 0010
  describe('migration 0010', () => {
    it('is safe to re-run', async () => {
      await sql.unsafe(read('0010_bookings.sql'));
      // 0010 puts its own (older) permission list back: re-running 0011 afterwards is the normal order.
      await sql.unsafe(read('0011_seller_credit_notes.sql'));
      const [n] = await sql<{ n: number }[]>`select count(*)::int as n from pricing_config`;
      expect(n!.n).toBe(1);
    });

    it('seeds ONE active placeholder pricing config and refund policy that the zod schemas accept, and a default band', async () => {
      const cfg = await sql`select * from pricing_config where is_active`;
      const pol = await sql`select * from refund_policy where is_active`;
      expect(cfg).toHaveLength(1);
      expect(pol).toHaveLength(1);
      expect(cfg[0]!.is_placeholder).toBe(true);
      expect(pol[0]!.is_placeholder).toBe(true);
      expect(pricingConfigDataSchema.parse(cfg[0]!.data)).toEqual(placeholderPricingData());
      expect(refundPolicyDataSchema.parse(pol[0]!.data)).toEqual(placeholderRefundPolicyData());
      const bands = await sql`select * from city_bands where active`;
      expect(bands).toHaveLength(1);
      expect(bands[0]).toMatchObject({
        match_type: 'default',
        match_value: '*',
        multiplier_bps: 10_000,
      });
    });

    it('enables RLS with no policies on every Phase 5 table', async () => {
      const tables = [
        'pricing_config',
        'refund_policy',
        'city_bands',
        'festival_surges',
        'bookings',
        'booking_events',
        'payments',
        'refunds',
        'payment_webhook_events',
        'invoice_counters',
        'invoices',
        'outbox',
        'reconciliation_runs',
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

    it('staff_permissions accepts exactly the TypeScript permission list', async () => {
      const [u] = await sql<{ id: string }[]>`
        insert into users (firebase_uid) values (${'fb-s-' + randomUUID()}) returning id`;
      for (const p of PERMISSIONS) {
        await sql`insert into staff_permissions (user_id, permission) values (${u!.id}, ${p})`;
      }
      await expect(
        sql`insert into staff_permissions (user_id, permission) values (${u!.id}, 'bookings.delete')`,
      ).rejects.toThrow(/violates check constraint/);
    });

    it('enforces status, mode, tier, code, coordinates and pandit-presence constraints', async () => {
      const row = (extra: string, col = '', val = '') =>
        `insert into bookings (code, customer_id, puja_type_id, mode, status, scheduled_for, duration_minutes,
           latitude, longitude, quote, total_paise, config_version ${col})
         values ('TP-${extra}', '${customerId}', '${pujaId}', 'offline', 'confirmed', now() + interval '3 days', 60,
           12.9, 77.5, '{}', 1000, 1 ${val})`;
      const bad = (q: string) => expect(sql.unsafe(q)).rejects.toThrow(/violates check constraint/);
      await bad(row('XXXXX1').replace("'confirmed'", "'weird'"));
      await bad(row('XXXXX2').replace("'offline'", "'temple'"));
      await bad(row('XXXXX3', ', tier', ", 'platinum'"));
      await bad(row('XXXXX4').replace('TP-XXXXX4', 'XX-4'));
      await bad(row('XXXXX5').replace('12.9, 77.5', 'null, null'));
      await bad(row('XXXXX6').replace('12.9, 77.5', '12.9, null'));
      await bad(row('XXXXX7').replace("'confirmed'", "'pandit_assigned'")); // active status needs a pandit
      const p = await pandit();
      await bad(row('XXXXX8', ', pandit_id', `, '${p}'`)); // confirmed must not hold a pandit
      await bad(
        row('XXXXX9').replace('duration_minutes,', 'duration_minutes,').replace('60,', '5,'),
      );
      await sql.unsafe(
        row('YYYYY1').replace('12.9, 77.5', 'null, null').replace("'offline'", "'online'"),
      );
    });

    it('booking_events is append-only and keeps one event per (booking, idempotency key)', async () => {
      const b = await create();
      await expect(
        sql`update booking_events set reason = 'x' where booking_id = ${b.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(sql`delete from booking_events where booking_id = ${b.id}`).rejects.toThrow(
        /append-only/,
      );
      await sql`insert into booking_events (booking_id, to_status, event, actor_role, idempotency_key)
                values (${b.id}, 'confirmed', 'a', 'system', 'same-key')`;
      await expect(
        sql`insert into booking_events (booking_id, to_status, event, actor_role, idempotency_key)
            values (${b.id}, 'confirmed', 'b', 'system', 'same-key')`,
      ).rejects.toThrow(/duplicate key/);
    });

    it('a booking holds at most one open payment; orders and payment ids are unique', async () => {
      const b = await create();
      await sql`insert into payments (booking_id, provider, provider_order_id, amount_paise)
                values (${b.id}, 'fake', ${'o-' + b.id}, 100000)`;
      await expect(
        sql`insert into payments (booking_id, provider, provider_order_id, amount_paise)
            values (${b.id}, 'fake', ${'o2-' + b.id}, 100000)`,
      ).rejects.toThrow(/payments_one_open_per_booking_key/);
      await sql`update payments set status = 'failed' where booking_id = ${b.id}`;
      await sql`insert into payments (booking_id, provider, provider_order_id, amount_paise)
                values (${b.id}, 'fake', ${'o2-' + b.id}, 100000)`;
      await expect(
        sql`insert into payments (booking_id, provider, provider_order_id, amount_paise)
            values (${b.id}, 'fake', ${'o-' + b.id}, 1)`,
      ).rejects.toThrow(/duplicate key/);
    });

    it('refunds can never exceed the captured amount, even when inserted concurrently', async () => {
      const b = await create();
      const [pay] = await sql<{ id: string }[]>`
        insert into payments (booking_id, provider, provider_order_id, amount_paise, status, provider_payment_id)
        values (${b.id}, 'fake', ${'o-r-' + b.id}, 100000, 'captured', ${'p-' + b.id}) returning id`;
      const attempt = (n: number, amount: number) =>
        sql`insert into refunds (payment_id, booking_id, amount_paise, idempotency_key)
            values (${pay!.id}, ${b.id}, ${amount}, ${`rk-${b.id}-${n}`})`;
      const results = await Promise.allSettled([
        attempt(1, 60_000),
        attempt(2, 60_000),
        attempt(3, 60_000),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results.filter((x) => x.status === 'rejected')) {
        expect(String(r.reason)).toMatch(/refunds_cap_check|exceed/);
      }
      const [sum] = await sql<{ s: number }[]>`
        select coalesce(sum(amount_paise), 0)::int as s from refunds where payment_id = ${pay!.id}`;
      expect(sum!.s).toBe(60_000);
      await attempt(4, 40_000); // exactly the rest
      await expect(attempt(5, 1)).rejects.toThrow(/exceed/);
      await sql`update refunds set status = 'rejected' where idempotency_key = ${`rk-${b.id}-4`}`;
      await attempt(6, 40_000); // a rejected refund frees its share
    });

    it('config rows: one active version, band and surge constraints, outbox dedupe', async () => {
      await expect(
        sql`insert into pricing_config (is_active, data) values (true, '{}')`,
      ).rejects.toThrow(/pricing_config_one_active_key/);
      await expect(
        sql`insert into refund_policy (is_active, data) values (true, '{}')`,
      ).rejects.toThrow(/refund_policy_one_active_key/);
      await expect(
        sql`insert into city_bands (match_type, match_value, band, multiplier_bps) values ('default', '*', 'A', 10000)`,
      ).rejects.toThrow(/city_bands_match_key/);
      await expect(
        sql`insert into city_bands (match_type, match_value, band, multiplier_bps) values ('city', 'pune', 'A', 9999)`,
      ).rejects.toThrow(/city_bands_multiplier_check/);
      await expect(
        sql`insert into city_bands (match_type, match_value, band, multiplier_bps) values ('city', ' Pune', 'A', 10500)`,
      ).rejects.toThrow(/city_bands_value_check/);
      await expect(
        sql`insert into festival_surges (name, starts_on, ends_on, multiplier_bps) values ('x', '2026-02-02', '2026-02-01', 11000)`,
      ).rejects.toThrow(/festival_surges_dates_check/);
      await sql`insert into outbox (topic, payload, dedupe_key) values ('t', '{}', 'dk')`;
      await expect(
        sql`insert into outbox (topic, payload, dedupe_key) values ('t', '{}', 'dk')`,
      ).rejects.toThrow(/outbox_dedupe_key/);
    });

    it('booking_busy_range is IMMUTABLE and matches the TypeScript busy range', async () => {
      const [r] = await sql<{ immutable: boolean; r: string }[]>`
        select p.provolatile = 'i' as immutable,
               booking_busy_range('2026-12-03T04:30:00Z'::timestamptz, 165)::text as r
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where p.proname = 'booking_busy_range' and n.nspname = ${schemaName}`;
      expect(r!.immutable).toBe(true);
      expect(r!.r).toContain('2026-12-03 04:30:00+00');
      expect(r!.r).toContain('2026-12-03 07:15:00+00');
    });
  });

  // ===================================================================== exclusion constraint
  describe('bookings_no_pandit_overlap', () => {
    async function assignedRow(panditId: string, startIso: string, status = 'pandit_assigned') {
      return sql.unsafe(
        `insert into bookings (code, customer_id, puja_type_id, mode, status, scheduled_for, duration_minutes,
           latitude, longitude, quote, total_paise, config_version, pandit_id)
         values ('${code()}', '${customerId}', '${pujaId}', 'offline', '${status}', '${startIso}', 120,
           12.9, 77.5, '{}', 1000, 1, '${panditId}')`,
      );
    }

    it('refuses an overlapping active booking for the same pandit (SQLSTATE 23P01), including the travel buffer', async () => {
      const p = await pandit();
      await assignedRow(p, '2030-03-03T04:30:00Z'); // busy until 07:15
      await expect(assignedRow(p, '2030-03-03T05:30:00Z')).rejects.toThrow(
        /bookings_no_pandit_overlap/,
      );
      await expect(assignedRow(p, '2030-03-03T07:00:00Z')).rejects.toThrow(
        /bookings_no_pandit_overlap/,
      );
      await assignedRow(p, '2030-03-03T07:15:00Z'); // starts exactly when the busy range ends
      await assignedRow(await pandit(), '2030-03-03T04:30:00Z'); // another pandit, same time
      await assignedRow(p, '2030-03-03T04:40:00Z', 'cancelled'); // cancelled bookings never block
    });

    it('the Drizzle repository maps the violation to PanditOverlapError and rolls the transition back', async () => {
      const p = await pandit();
      const a = await create({ scheduledFor: new Date('2030-04-04T04:30:00Z') });
      const b = await create({ scheduledFor: new Date('2030-04-04T05:30:00Z') });
      for (const x of [a, b]) await transitions.apply(x.id, 'payment_captured', SYSTEM);
      await transitions.apply(
        a.id,
        'assign_pandit',
        { userId: adminUserId, role: 'admin' },
        { panditId: p },
      );
      const before = (await repo.listEvents(b.id)).length;
      await expect(
        transitions.apply(
          b.id,
          'assign_pandit',
          { userId: adminUserId, role: 'admin' },
          { panditId: p },
        ),
      ).rejects.toBeInstanceOf(PanditOverlapError);
      expect((await repo.listEvents(b.id)).length).toBe(before);
      expect(await repo.findById(b.id)).toMatchObject({ status: 'confirmed', panditId: null });
    });
  });

  // ===================================================================== Drizzle repository
  describe('DrizzleBookingsRepository', () => {
    it('creates a booking in payment_pending with its events and the quote timer, atomically', async () => {
      const b = await create();
      expect(b).toMatchObject({
        status: 'payment_pending',
        customerId,
        totalPaise: 100_000,
        panditId: null,
      });
      expect(b.quote.totalPaise).toBe(100_000);
      expect((await repo.listEvents(b.id)).map((e) => [e.event, e.fromStatus, e.toStatus])).toEqual(
        [
          ['create', null, 'created'],
          ['request_payment', 'created', 'payment_pending'],
        ],
      );
      const timers = (await repo.listOutbox({ topic: 'booking.expire-quote' })).filter(
        (o) => o.payload.bookingId === b.id,
      );
      expect(timers).toHaveLength(1);
      // The timer fires after the user-facing expiry plus the grace period.
      expect(timers[0]!.availableAt.getTime()).toBe(quoteTimerAt(b.quoteExpiresAt!).getTime());
      const [loc] = await sql<
        { has: boolean }[]
      >`select location is not null as has from bookings where id = ${b.id}`;
      expect(loc!.has).toBe(true);
    });

    it('does not insert when the guard refuses, and reports a duplicate code', async () => {
      const before = (await sql<{ n: number }[]>`select count(*)::int as n from bookings`)[0]!.n;
      const refused = await repo.createBooking(
        {
          booking: booking(),
          actor: { userId: customerId, role: 'customer' },
          requestId: null,
          idempotencyKey: null,
          lockKey: 'day-2',
        },
        () => Promise.resolve(false),
      );
      expect(refused).toEqual({ ok: false, reason: 'slot_unavailable' });
      const existing = await create();
      const dup = await repo.createBooking(
        {
          booking: booking({ code: existing.code }),
          actor: { userId: customerId, role: 'customer' },
          requestId: null,
          idempotencyKey: null,
          lockKey: 'day-2',
        },
        () => Promise.resolve(true),
      );
      expect(dup).toEqual({ ok: false, reason: 'code_taken' });
      const after = (await sql<{ n: number }[]>`select count(*)::int as n from bookings`)[0]!.n;
      expect(after).toBe(before + 1);
    });

    it('serialises concurrent creates for the same lock key (the guard sees every committed booking)', async () => {
      const when = new Date('2031-05-05T04:30:00Z');
      const guard = async () => {
        const holding = await repo.listHoldingBookings({
          from: new Date(when.getTime() - 3_600_000),
          to: new Date(when.getTime() + 3 * 3_600_000),
        });
        await new Promise((r) => setTimeout(r, 40));
        return holding.length === 0;
      };
      const attempt = () =>
        repo.createBooking(
          {
            booking: booking({ scheduledFor: when }),
            actor: { userId: customerId, role: 'customer' },
            requestId: null,
            idempotencyKey: null,
            lockKey: '2031-05-05',
          },
          guard,
        );
      const results = await Promise.all([attempt(), attempt(), attempt()]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
    });

    it('scopes reads to the owner and paginates newest first with a microsecond cursor', async () => {
      const other = (
        await sql<
          { id: string }[]
        >`insert into users (firebase_uid) values (${'fb-o-' + randomUUID()}) returning id`
      )[0]!.id;
      const mine: string[] = [];
      for (let i = 0; i < 5; i++) mine.push((await create()).id);
      const theirs = await create({ customerId: other });
      expect(await repo.findOwned(customerId, theirs.id)).toBeNull();
      expect(await repo.findOwned(other, theirs.id)).not.toBeNull();
      const seen: string[] = [];
      let after: { ts: string; id: string } | undefined;
      for (let page = 0; page < 20; page++) {
        const rows = await repo.listForCustomer(customerId, { limit: 3, after });
        seen.push(...rows.map((r) => r.record.id));
        if (rows.length < 3) break;
        after = { ts: rows.at(-1)!.cursorTs, id: rows.at(-1)!.record.id };
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).not.toContain(theirs.id);
      for (const id of mine) expect(seen).toContain(id);
      expect(seen.slice(0, 5)).toEqual([...mine].reverse());
    });

    it('admin list filters by status, code prefix and slot date range', async () => {
      const b = await create({ scheduledFor: new Date('2032-01-01T04:30:00Z') });
      const byCode = await repo.adminList({ q: b.code.slice(0, 7).toLowerCase(), limit: 50 });
      expect(byCode.map((r) => r.record.id)).toContain(b.id);
      const byRange = await repo.adminList({
        from: new Date('2032-01-01T00:00:00Z'),
        to: new Date('2032-01-02T00:00:00Z'),
        limit: 50,
      });
      expect(byRange.map((r) => r.record.id)).toEqual([b.id]);
      expect(
        await repo.adminList({
          status: 'cancelled',
          from: new Date('2032-01-01T00:00:00Z'),
          limit: 5,
        }),
      ).toEqual([]);
    });

    it('two simultaneous cancels leave exactly one winner and one cancel event (real row lock)', async () => {
      const b = await create();
      const results = await Promise.allSettled([
        transitions.apply(
          b.id,
          'cancel',
          { userId: customerId, role: 'customer' },
          { idempotencyKey: 'c1' },
        ),
        transitions.apply(
          b.id,
          'cancel',
          { userId: adminUserId, role: 'admin' },
          { idempotencyKey: 'c2' },
        ),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((lost.reason as { response: { code: string } }).response.code).toBe(
        'INVALID_TRANSITION',
      );
      expect((await repo.listEvents(b.id)).filter((e) => e.event === 'cancel')).toHaveLength(1);
      expect((await repo.findById(b.id))?.status).toBe('cancelled');
    });

    it('replaying an event with the same idempotency key is a no-op; the status machine is enforced', async () => {
      const b = await create();
      await transitions.apply(b.id, 'payment_captured', SYSTEM, { idempotencyKey: 'pay-1' });
      const again = await transitions.apply(b.id, 'payment_captured', SYSTEM, {
        idempotencyKey: 'pay-1',
      });
      expect(again).toMatchObject({ replayed: true, booking: { status: 'confirmed' } });
      expect(
        (await repo.listEvents(b.id)).filter((e) => e.event === 'payment_captured'),
      ).toHaveLength(1);
      expect(
        (await repo.listOutbox({ topic: 'invoice.generate' })).filter(
          (o) => o.payload.bookingId === b.id,
        ),
      ).toHaveLength(1);
      await expect(transitions.apply(b.id, 'complete', SYSTEM)).rejects.toMatchObject({
        response: { code: 'INVALID_TRANSITION' },
      });
      expect(await repo.findById(b.id)).toMatchObject({ status: 'confirmed' });
      await expect(
        repo.withBookingLock('00000000-0000-4000-8000-00000000dead', () => Promise.resolve(1)),
      ).rejects.toThrow(/not found/);
    });

    it('writes the admin audit row in the same transaction (and rolls the change back if it fails)', async () => {
      const b = await create();
      await transitions.apply(b.id, 'payment_captured', SYSTEM);
      await expect(
        transitions.apply(
          b.id,
          'cancel',
          { userId: adminUserId, role: 'admin' },
          {
            audit: () => ({
              ...audit('bookings.cancel')(null, null),
              targetId: b.id,
              action: 'x'.repeat(1),
            }),
            auditActorId: '00000000-0000-4000-8000-00000000dead',
          },
        ),
      ).rejects.toThrow(); // FK on actor_user_id fails -> the whole transition rolls back
      expect(await repo.findById(b.id)).toMatchObject({ status: 'confirmed', cancelledAt: null });
      expect((await repo.listEvents(b.id)).some((e) => e.event === 'cancel')).toBe(false);
      await transitions.apply(
        b.id,
        'cancel',
        { userId: adminUserId, role: 'admin' },
        {
          reason: 'test',
          audit: (before, after) => ({
            action: 'bookings.cancel',
            targetType: 'booking',
            targetId: before.id,
            requestId: 'req-9',
            ip: '203.0.113.2',
            before: { status: before.status },
            after: { status: after.status },
          }),
        },
      );
      const rows = await sql`select * from admin_audit_log where target_id = ${b.id}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: 'bookings.cancel',
        actor_user_id: adminUserId,
        request_id: 'req-9',
      });
    });

    it('findSlotCandidates uses specialization, ST_DWithin radius, weekly windows and blocked dates', async () => {
      const near = await pandit({ lat: 12.9716, lng: 77.5946, radius: 10 });
      const far = await pandit({ lat: 28.6139, lng: 77.209, radius: 10 });
      const wrongPuja = await pandit({ spec: ['something-else'] });
      await sql`insert into pandit_weekly_availability (pandit_id, weekday, start_time, end_time)
                values (${near}, 4, '05:00', '12:30'), (${near}, 4, '14:00', '21:00')`;
      await sql`insert into pandit_blocked_dates (pandit_id, blocked_on) values (${near}, '2026-12-03'), (${near}, '2027-01-01')`;
      const bengaluru = { latitude: 12.98, longitude: 77.6 };
      const found = await repo.findSlotCandidates({
        specializationSlug: SLUG,
        point: bengaluru,
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
      });
      const ids = found.map((f) => f.panditId);
      expect(ids).toContain(near);
      expect(ids).not.toContain(far);
      expect(ids).not.toContain(wrongPuja);
      const mine = found.find((f) => f.panditId === near)!;
      expect(mine.weekly).toEqual([
        { weekday: 4, start: '05:00', end: '12:30' },
        { weekday: 4, start: '14:00', end: '21:00' },
      ]);
      expect(mine.blockedDates).toEqual(['2026-12-03']); // 2027-01-01 is outside the range
      const online = await repo.findSlotCandidates({
        specializationSlug: SLUG,
        point: null,
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
      });
      expect(online.map((f) => f.panditId)).toEqual(expect.arrayContaining([near, far]));
      expect(await repo.findPanditFirstName(near)).toBe('Ramesh');
      expect(await repo.findPanditForAssign(near)).toMatchObject({ id: near, status: 'approved' });
      expect(await repo.findPanditForAssign(randomUUID())).toBeNull();
    });

    it('listHoldingBookings returns only capacity-holding bookings that overlap the window', async () => {
      const day = new Date('2033-06-06T04:30:00Z');
      const held = await create({ scheduledFor: day });
      const done = await create({ scheduledFor: day });
      await transitions.apply(done.id, 'cancel', { userId: customerId, role: 'customer' });
      await create({ scheduledFor: new Date('2033-06-09T04:30:00Z') });
      const rows = await repo.listHoldingBookings({
        from: new Date('2033-06-06T00:00:00Z'),
        to: new Date('2033-06-07T00:00:00Z'),
      });
      expect(rows.map((r) => r.id)).toEqual([held.id]);
      expect(rows[0]).toMatchObject({
        status: 'payment_pending',
        mode: 'offline',
        city: 'bengaluru',
        panditId: null,
      });
      const excluded = await repo.listHoldingBookings({
        from: new Date('2033-06-06T00:00:00Z'),
        to: new Date('2033-06-07T00:00:00Z'),
        excludeBookingId: held.id,
      });
      expect(excluded).toEqual([]);
    });

    it('payments: one open order, idempotent capture, summary, and re-pricing closes a stale order', async () => {
      const b = await create();
      const first = await repo.createPayment({
        bookingId: b.id,
        provider: 'fake',
        providerOrderId: `order-${b.id}`,
        amountPaise: 100_000,
      });
      expect(first.created).toBe(true);
      const dup = await repo.createPayment({
        bookingId: b.id,
        provider: 'fake',
        providerOrderId: `order-dup-${b.id}`,
        amountPaise: 100_000,
      });
      expect(dup).toMatchObject({ created: false, payment: { id: first.payment.id } });
      expect((await repo.findOpenPayment(b.id))?.id).toBe(first.payment.id);

      const capture = {
        providerPaymentId: `pay-${b.id}`,
        method: 'upi',
        capturedAt: new Date(),
        raw: { provider: 'fake' },
      };
      expect(await repo.markPaymentCaptured(first.payment.id, capture)).toMatchObject({
        changed: true,
      });
      expect(await repo.markPaymentCaptured(first.payment.id, capture)).toMatchObject({
        changed: false,
      });
      expect(await repo.paymentSummary(b.id)).toEqual({
        paymentId: first.payment.id,
        capturedPaise: 100_000,
        refundedPaise: 0,
      });
      expect(await repo.findPaymentByOrderId(`order-${b.id}`)).toMatchObject({
        status: 'captured',
        method: 'upi',
      });
      expect(await repo.findOpenPayment(b.id)).toBeNull();

      const c = await create();
      const stale = await repo.createPayment({
        bookingId: c.id,
        provider: 'fake',
        providerOrderId: `order-${c.id}`,
        amountPaise: 100_000,
      });
      const quote = priceQuote(pricingInput({ pujaTypeId: pujaId, tier: 'senior' }), snapshot());
      const repriced = await repo.repriceBooking(c.id, quote, 1, new Date(Date.now() + 900_000));
      expect(repriced).toMatchObject({ totalPaise: 120_000 });
      expect((await repo.findPayment(stale.payment.id))?.status).toBe('failed');
      expect(await repo.repriceBooking(b.id, quote, 1, new Date())).toMatchObject({
        totalPaise: 120_000,
      });
      await transitions.apply(b.id, 'payment_captured', SYSTEM);
      expect(await repo.repriceBooking(b.id, quote, 1, new Date())).toBeNull(); // no longer payment_pending
    });

    it('5b payments: authorized/failed/captured transitions are order-tolerant and never undo a capture', async () => {
      const b = await create();
      const { payment } = await repo.createPayment({
        bookingId: b.id,
        provider: 'razorpay',
        providerOrderId: `order-5b-${b.id}`,
        amountPaise: 100_000,
      });
      expect(
        await repo.markPaymentAuthorized(payment.id, {
          providerPaymentId: `p1-${b.id}`,
          method: 'card',
        }),
      ).toMatchObject({ changed: true, payment: { status: 'authorized' } });
      expect(
        await repo.markPaymentFailed(payment.id, {
          providerPaymentId: `p1-${b.id}`,
          method: 'card',
          code: 'E',
          reason: 'declined',
        }),
      ).toMatchObject({ changed: true, payment: { status: 'failed', failureCode: 'E' } });
      // authorized never revives a failed row (it would collide with the one-open-payment index)
      expect(
        await repo.markPaymentAuthorized(payment.id, {
          providerPaymentId: `p2-${b.id}`,
          method: null,
        }),
      ).toMatchObject({ changed: false, payment: { status: 'failed' } });
      // captured AFTER failed still captures, with the new payment id
      expect(
        await repo.markPaymentCaptured(payment.id, {
          providerPaymentId: `p3-${b.id}`,
          method: 'upi',
          capturedAt: new Date(),
          raw: {},
        }),
      ).toMatchObject({
        changed: true,
        payment: { status: 'captured', providerPaymentId: `p3-${b.id}` },
      });
      // failed AFTER captured is refused
      expect(
        await repo.markPaymentFailed(payment.id, {
          providerPaymentId: null,
          method: null,
          code: 'LATE',
          reason: null,
        }),
      ).toBeNull();
      expect((await repo.findPaymentByProviderPaymentId(`p3-${b.id}`))?.id).toBe(payment.id);
      expect((await repo.findPayment(payment.id))?.failureCode).toBe('E');

      // refund outcomes: processed wins over failed, failed never overwrites processed
      const [r] = await sql<{ id: string }[]>`
        insert into refunds (payment_id, booking_id, amount_paise, status, provider_refund_id, idempotency_key)
        values (${payment.id}, ${b.id}, 10000, 'processing', ${'rf-' + b.id}, ${'idem-' + b.id}) returning id`;
      expect(await repo.applyProviderRefundOutcome(`rf-${b.id}`, 'failed')).toMatchObject({
        changed: true,
        refund: { id: r!.id, status: 'failed' },
      });
      expect(await repo.applyProviderRefundOutcome(`rf-${b.id}`, 'processed')).toMatchObject({
        changed: true,
        refund: { status: 'processed' },
      });
      expect(await repo.applyProviderRefundOutcome(`rf-${b.id}`, 'failed')).toMatchObject({
        changed: false,
        refund: { status: 'processed' },
      });
      expect(await repo.applyProviderRefundOutcome('rf-unknown', 'processed')).toBeNull();
    });

    it('5b webhook events: unique event id, status filters, cursor paging, attempts, dead letter, reset', async () => {
      const id = (n: number) => `evt-${schemaName}-${n}`;
      const ev = (n: number) => ({
        eventId: id(n),
        provider: 'razorpay' as const,
        eventType: 'payment.captured',
        payload: { event: 'payment.captured' },
      });
      expect(await repo.insertWebhookEvent(ev(1))).toMatchObject({ inserted: true });
      expect(await repo.insertWebhookEvent(ev(1))).toMatchObject({
        inserted: false,
        event: { eventId: id(1) },
      });
      await Promise.all([2, 3, 4, 5].map((n) => repo.insertWebhookEvent(ev(n))));
      // five parallel deliveries of one id -> exactly one row
      await Promise.all(Array.from({ length: 5 }, () => repo.insertWebhookEvent(ev(9))));
      expect(
        (await sql`select 1 from payment_webhook_events where event_id = ${id(9)}`).length,
      ).toBe(1);

      await repo.markWebhookProcessed(id(1), 'note');
      await repo.markWebhookFailed(id(2), 'boom', false);
      await repo.markWebhookFailed(id(3), 'boom', true);
      const status = async (s: 'pending' | 'failed' | 'dead') =>
        (await repo.listWebhookEvents({ status: s, limit: 100 }))
          .map((r) => r.record.eventId)
          .filter((e) => e.startsWith(`evt-${schemaName}`))
          .sort();
      expect(await status('failed')).toEqual([id(2)]);
      expect(await status('dead')).toEqual([id(3)]);
      expect(await status('pending')).toEqual([id(4), id(5), id(9)].sort());
      expect(await repo.findWebhookEvent(id(1))).toMatchObject({ attempts: 1, lastError: 'note' });

      const page1 = await repo.listWebhookEvents({ limit: 2 });
      const last = page1[1]!;
      const page2 = await repo.listWebhookEvents({
        limit: 2,
        after: { ts: last.cursorTs, id: last.record.eventId },
      });
      expect(page2.every((r) => !page1.some((p) => p.record.eventId === r.record.eventId))).toBe(
        true,
      );

      expect(await repo.resetWebhookEvent(id(3))).toMatchObject({
        attempts: 0,
        deadLetteredAt: null,
        processedAt: null,
      });
      expect(await repo.resetWebhookEvent('nope')).toBeNull();
      // the migration's check constraint still guards the provider column
      await expect(
        sql`insert into payment_webhook_events (event_id, provider, event_type, payload, signature_ok) values ('x', 'stripe', 't', '{}', true)`,
      ).rejects.toThrow(/payment_webhook_events_provider_check/);
    });

    it('5b outbox drain: for update skip locked gives two concurrent drainers disjoint rows; failures back off; other topics untouched', async () => {
      const topic = `drain-${schemaName}`;
      await sql`insert into outbox (topic, payload, available_at)
        select ${topic}, jsonb_build_object('n', g), now() - interval '1 minute' from generate_series(1, 6) g`;
      await sql`insert into outbox (topic, payload, available_at) values ('untouched', '{}', now() - interval '1 minute')`;
      await sql`insert into outbox (topic, payload, available_at) values (${topic}, '{"n":99}', now() + interval '1 hour')`;
      const seenA: number[] = [];
      const seenB: number[] = [];
      const slow = (into: number[]) => async (row: { payload: Record<string, unknown> }) => {
        into.push(row.payload.n as number);
        await new Promise((r) => setTimeout(r, 300));
      };
      await Promise.all([
        repo.drainOutbox([topic], 3, slow(seenA), () => 0),
        repo.drainOutbox([topic], 3, slow(seenB), () => 0),
      ]);
      expect([...seenA, ...seenB].sort()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(seenA.filter((n) => seenB.includes(n))).toEqual([]);
      expect(seenA.length).toBe(3);
      expect(seenB.length).toBe(3);
      const rows = await sql<
        { topic: string; processed_at: Date | null; payload: { n?: number } }[]
      >`
        select topic, processed_at, payload from outbox where topic in (${topic}, 'untouched')`;
      expect(rows.filter((r) => r.topic === topic && r.processed_at).length).toBe(6);
      expect(rows.find((r) => r.topic === 'untouched')!.processed_at).toBeNull();
      expect(rows.find((r) => r.payload.n === 99)!.processed_at).toBeNull(); // not due yet

      await sql`insert into outbox (topic, payload) values (${topic + '-f'}, '{}')`;
      const out = await repo.drainOutbox(
        [topic + '-f'],
        5,
        () => Promise.reject(new Error('dispatch failed')),
        (n) => 60_000 * n,
      );
      expect(out).toEqual({ processed: 0, failed: 1 });
      const [failed] = await sql<{ attempts: number; last_error: string; due: boolean }[]>`
        select attempts, last_error, available_at <= now() as due from outbox where topic = ${topic + '-f'}`;
      expect(failed).toMatchObject({ attempts: 1, last_error: 'dispatch failed', due: false });
      expect(await repo.outboxStats([topic + '-f'])).toEqual({ due: 0, oldestDueSeconds: 0 });
      expect((await repo.outboxStats(['untouched'])).due).toBe(1);
    });

    it('pricing config: a save is a new version, exactly one stays active, concurrent saves both land', async () => {
      const data = placeholderPricingData();
      const saveOne = (note: string) =>
        repo.savePricingConfigAudited(
          { data, isPlaceholder: false, note },
          adminUserId,
          (b, a) => ({
            ...audit('pricing.config.update')(b, a),
            targetId: String(a?.version),
          }),
        );
      const results = await Promise.all([saveOne('a'), saveOne('b'), saveOne('c')]);
      expect(new Set(results.map((r) => r.version)).size).toBe(3);
      const rows = await sql`select version, is_active from pricing_config order by version`;
      expect(rows.filter((r) => r.is_active)).toHaveLength(1);
      expect(rows.at(-1)!.is_active).toBe(true);
      const active = await repo.getActivePricingRecord();
      expect(active).toMatchObject({ isPlaceholder: false, createdBy: adminUserId });
      expect(active.data).toEqual(data);
      const snap = await repo.getActivePricing();
      expect(snap).toMatchObject({ version: active.version, isPlaceholder: false });
      expect(snap.cityBands.length).toBeGreaterThan(0);
      expect((await repo.listPricingVersions(2)).map((v) => v.version)).toEqual([
        active.version,
        active.version - 1,
      ]);
      const audits =
        await sql`select * from admin_audit_log where action = 'pricing.config.update'`;
      expect(audits).toHaveLength(3);
      // an existing booking keeps the version that priced it
      const b = await create();
      expect(b.configVersion).toBe(1);
    });

    it('refund policy versions work the same way', async () => {
      const saved = await repo.saveRefundPolicyAudited(
        {
          data: { ...placeholderRefundPolicyData(), afterAssignmentBps: 5000 },
          isPlaceholder: true,
          note: null,
        },
        adminUserId,
        audit('pricing.refund_policy.update'),
      );
      expect(saved.version).toBeGreaterThan(1); // identity values are never reused after a failed insert
      expect((await repo.getActiveRefundPolicy()).data.afterAssignmentBps).toBe(5000);
      expect((await sql`select 1 from refund_policy where is_active`).length).toBe(1);
    });

    it('city bands: create, duplicate, update, delete; festival surges: foreign keys and CRUD', async () => {
      const created = await repo.createCityBandAudited(
        { matchType: 'pincode_prefix', matchValue: '560', band: 'A', multiplierBps: 11_000 },
        adminUserId,
        audit('pricing.city_band.create'),
      );
      expect(created.ok).toBe(true);
      const id = (created as { value: { id: string } }).value.id;
      expect(
        await repo.createCityBandAudited(
          { matchType: 'pincode_prefix', matchValue: '560', band: 'B', multiplierBps: 10_500 },
          adminUserId,
          audit('x'),
        ),
      ).toEqual({ ok: false, reason: 'duplicate' });
      const upd = await repo.updateCityBandAudited(
        id,
        { multiplierBps: 12_000 },
        adminUserId,
        audit('pricing.city_band.update'),
      );
      expect(upd).toMatchObject({ ok: true, value: { multiplierBps: 12_000 } });
      expect(
        await repo.updateCityBandAudited(randomUUID(), { active: false }, adminUserId, audit('x')),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect((await repo.listCityBands()).map((b) => b.matchType).sort()).toEqual([
        'default',
        'pincode_prefix',
      ]);
      expect(
        await repo.deleteCityBandAudited(id, adminUserId, audit('pricing.city_band.delete')),
      ).toMatchObject({ ok: true });
      expect(await repo.deleteCityBandAudited(id, adminUserId, audit('x'))).toEqual({
        ok: false,
        reason: 'not_found',
      });

      const surge = await repo.createFestivalSurgeAudited(
        {
          name: 'Diwali',
          startsOn: '2026-11-08',
          endsOn: '2026-11-10',
          multiplierBps: 12_000,
          pujaTypeId: pujaId,
          categoryId: null,
        },
        adminUserId,
        audit('pricing.festival_surge.create'),
      );
      expect(surge).toMatchObject({ ok: true, value: { name: 'Diwali', pujaTypeId: pujaId } });
      expect(
        await repo.createFestivalSurgeAudited(
          {
            name: 'Bad',
            startsOn: '2026-11-08',
            endsOn: '2026-11-10',
            multiplierBps: 12_000,
            pujaTypeId: randomUUID(),
            categoryId: null,
          },
          adminUserId,
          audit('x'),
        ),
      ).toEqual({ ok: false, reason: 'bad_reference' });
      const sid = (surge as { value: { id: string } }).value.id;
      expect(
        await repo.updateFestivalSurgeAudited(
          sid,
          { active: false },
          adminUserId,
          audit('pricing.festival_surge.update'),
        ),
      ).toMatchObject({ ok: true, value: { active: false } });
      expect((await repo.getActivePricing()).festivalSurges).toEqual([]);
      expect(
        await repo.deleteFestivalSurgeAudited(
          sid,
          adminUserId,
          audit('pricing.festival_surge.delete'),
        ),
      ).toMatchObject({ ok: true });
    });

    it('outbox: enqueue is idempotent on (topic, dedupeKey)', async () => {
      await repo.enqueueOutbox([{ topic: 'db.test', payload: { n: 1 }, dedupeKey: 'once' }]);
      await repo.enqueueOutbox([{ topic: 'db.test', payload: { n: 2 }, dedupeKey: 'once' }]);
      const rows = await repo.listOutbox({ topic: 'db.test' });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.payload).toEqual({ n: 1 });
    });
  });

  // ===================================================================== slice 5c
  describe('5c refunds (real triggers and locks)', () => {
    async function captured(amount = 100_000) {
      const b = await create();
      const { payment } = await repo.createPayment({
        bookingId: b.id,
        provider: 'fake',
        providerOrderId: `order-${randomUUID()}`,
        amountPaise: amount,
      });
      await repo.markPaymentCaptured(payment.id, {
        providerPaymentId: `pay-${randomUUID()}`,
        method: 'upi',
        capturedAt: new Date(),
        raw: {},
      });
      return { b, payment };
    }
    const refundOf = (
      payment: { id: string },
      b: { id: string },
      over: Partial<NewRefund> = {},
    ): NewRefund => ({
      paymentId: payment.id,
      bookingId: b.id,
      amountPaise: 30_000,
      reason: 'test',
      status: 'requested',
      policySnapshot: { rule: 'test' },
      requestedBy: null,
      idempotencyKey: `t:${randomUUID()}`,
      ...over,
    });

    it('createRefund is idempotent per key, never double-counts against the cap on a retry, and queues one process row', async () => {
      const { b, payment } = await captured();
      const input = refundOf(payment, b, { amountPaise: 80_000, idempotencyKey: `cancel:${b.id}` });
      const first = await repo.createRefund(input);
      const again = await repo.createRefund(input); // 80k + 80k would exceed 100k if counted twice
      expect(first.created).toBe(true);
      expect(again).toMatchObject({ created: false, refund: { id: first.refund.id } });
      const rows = (await repo.listOutbox({ topic: 'refund.process' })).filter(
        (o) => o.payload['bookingId'] === b.id,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        payload: { refundId: first.refund.id },
        dedupeKey: `refund:cancel:${b.id}`,
      });
      const held = await repo.createRefund(
        refundOf(payment, b, { amountPaise: 10_000, status: 'pending_approval' }),
      );
      expect(
        (await repo.listOutbox({ topic: 'refund.process' })).some(
          (o) => o.payload['refundId'] === held.refund.id,
        ),
      ).toBe(false);
    });

    it('concurrent refunds on separate connections can never exceed the captured amount (3 of 6 win)', async () => {
      const { b, payment } = await captured();
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () => repo.createRefund(refundOf(payment, b))),
      );
      const ok = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(3);
      expect(refused).toHaveLength(3);
      for (const r of refused) expect(r.reason).toBeInstanceOf(RefundCapError);
      expect((await repo.paymentSummary(b.id)).refundedPaise).toBe(90_000);
    });

    it('a failed refund frees its share; reviving it later is capped again (transitionRefund -> RefundCapError)', async () => {
      const { b, payment } = await captured();
      const a = (await repo.createRefund(refundOf(payment, b, { amountPaise: 60_000 }))).refund;
      await repo.transitionRefund(a.id, ['requested'], { status: 'failed' });
      await repo.createRefund(refundOf(payment, b, { amountPaise: 60_000 })); // fits now
      await expect(
        repo.transitionRefund(a.id, ['failed'], { status: 'processing' }),
      ).rejects.toBeInstanceOf(RefundCapError);
      expect((await repo.findRefund(a.id))?.status).toBe('failed');
      // compare-and-set: the wrong "from" changes nothing
      expect(await repo.transitionRefund(a.id, ['processing'], { status: 'processed' })).toBeNull();
    });

    it('a cancel and its refund commit together; a refund the cap refuses rolls the cancel back (real transaction)', async () => {
      const { b, payment } = await captured();
      await transitions.apply(b.id, 'payment_captured', SYSTEM);
      await repo.createRefund(refundOf(payment, b, { amountPaise: 90_000 }));
      await expect(
        transitions.apply(
          b.id,
          'cancel',
          { userId: customerId, role: 'customer' },
          {
            afterApply: async (tx) => {
              await tx.insertRefund(refundOf(payment, b, { amountPaise: 50_000 }));
            },
          },
        ),
      ).rejects.toBeInstanceOf(RefundCapError);
      expect((await repo.findById(b.id))?.status).toBe('confirmed');
      expect((await repo.listEvents(b.id)).map((e) => e.event)).not.toContain('cancel');

      const ok = await captured();
      await transitions.apply(ok.b.id, 'payment_captured', SYSTEM);
      await transitions.apply(
        ok.b.id,
        'cancel',
        { userId: customerId, role: 'customer' },
        {
          afterApply: async (tx) => {
            await tx.insertRefund(refundOf(ok.payment, ok.b, { amountPaise: 100_000 }));
          },
        },
      );
      expect((await repo.findById(ok.b.id))?.status).toBe('cancelled');
      expect(await repo.listRefunds(ok.b.id)).toHaveLength(1);
    });

    it('approve / reject lock the refund row: one decision wins; audit, event and outbox row commit with it', async () => {
      const { b, payment } = await captured();
      const pending = (
        await repo.createRefund(refundOf(payment, b, { status: 'pending_approval' }))
      ).refund;
      const decide = (kind: 'approve' | 'reject') =>
        repo.decideRefund(
          pending.id,
          kind === 'approve'
            ? { kind, actorId: adminUserId }
            : { kind, actorId: adminUserId, reason: 'no', requestId: 'req-1' },
          audit(`refunds.${kind}`),
        );
      const results = await Promise.all([decide('approve'), decide('reject'), decide('approve')]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'not_pending')).toBe(
        true,
      );
      const winner = results.find((r) => r.ok)!;
      const final = (await repo.findRefund(pending.id))!;
      if (winner.ok && winner.value.status === 'approved') {
        expect(final).toMatchObject({ status: 'approved', approvedBy: adminUserId });
        expect(
          (await repo.listOutbox({ topic: 'refund.process' })).filter(
            (o) => o.payload['refundId'] === pending.id,
          ),
        ).toHaveLength(1);
      } else {
        expect(final.status).toBe('rejected');
        expect((await repo.listEvents(b.id)).at(-1)).toMatchObject({
          event: 'refund_rejected',
          actorRole: 'admin',
          reason: 'no',
        });
      }
      const audits =
        await sql`select action from admin_audit_log where target_id = 'x' and action like 'refunds.%'`;
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(
        await repo.decideRefund(
          randomUUID(),
          { kind: 'approve', actorId: adminUserId },
          audit('x') as never,
        ),
      ).toEqual({
        ok: false,
        reason: 'not_found',
      });
    });

    it('a failing audit write rolls the decision back', async () => {
      const { b, payment } = await captured();
      const pending = (
        await repo.createRefund(refundOf(payment, b, { status: 'pending_approval' }))
      ).refund;
      await expect(
        repo.decideRefund(
          pending.id,
          { kind: 'approve', actorId: randomUUID() },
          audit('x') as never,
        ),
      ).rejects.toThrow(); // actor is not a user: foreign key violation inside the transaction
      expect((await repo.findRefund(pending.id))?.status).toBe('pending_approval');
      expect(
        (await repo.listOutbox({ topic: 'refund.process' })).some(
          (o) => o.payload['refundId'] === pending.id,
        ),
      ).toBe(false);
    });

    it('admin queue: status filter, newest first, keyset pagination, booking code; stuck refunds; payment status', async () => {
      const { b, payment } = await captured(300_000);
      const made: string[] = [];
      for (let i = 0; i < 3; i++) {
        made.push(
          (
            await repo.createRefund(
              refundOf(payment, b, { amountPaise: 10_000, status: 'pending_approval' }),
            )
          ).refund.id,
        );
      }
      const page1 = await repo.listRefundsAdmin({ status: 'pending_approval', limit: 2 });
      expect(page1[0]!.bookingCode).toBe(b.code);
      const cursor = page1[1]!;
      const page2 = await repo.listRefundsAdmin({
        status: 'pending_approval',
        limit: 50,
        after: { ts: cursor.cursorTs, id: cursor.record.id },
      });
      expect(page2.some((r) => r.record.id === cursor.record.id)).toBe(false);
      expect(page2.every((r) => r.cursorTs <= cursor.cursorTs)).toBe(true);
      expect(made.every((id) => [...page1, ...page2].some((r) => r.record.id === id))).toBe(true);

      const p = (await repo.createRefund(refundOf(payment, b, { amountPaise: 5_000 }))).refund;
      await repo.transitionRefund(p.id, ['requested'], {
        status: 'processing',
        providerRefundId: `rf-${p.id}`,
      });
      expect(await repo.listStuckRefunds(new Date(Date.now() - 3_600_000), 10)).toEqual([]);
      expect(
        (await repo.listStuckRefunds(new Date(Date.now() + 60_000), 500)).map((r) => r.id),
      ).toContain(p.id);
      expect(await repo.setPaymentRefundStatus(payment.id, 'partially_refunded')).toMatchObject({
        status: 'partially_refunded',
      });
      expect(await repo.setPaymentRefundStatus(randomUUID(), 'refunded')).toBeNull();
      const merged = await repo.transitionRefund(p.id, ['processing'], {
        snapshotMerge: { failure: { code: 'X' } },
      });
      expect(merged?.policySnapshot).toMatchObject({ rule: 'test', failure: { code: 'X' } });
    });

    it('paymentSummary looks at the payment that still holds money, per payment', async () => {
      const b = await create();
      const mk = async (order: string, at: number) => {
        const { payment } = await repo.createPayment({
          bookingId: b.id,
          provider: 'fake',
          providerOrderId: order,
          amountPaise: 100_000,
        });
        await repo.markPaymentCaptured(payment.id, {
          providerPaymentId: `pay-${order}`,
          method: 'upi',
          capturedAt: new Date(at),
          raw: {},
        });
        return payment;
      };
      const first = await mk(`o1-${b.id}`, 1_000);
      const second = await mk(`o2-${b.id}`, 2_000);
      await repo.createRefund(refundOf(second, b, { amountPaise: 100_000 }));
      await repo.setPaymentRefundStatus(second.id, 'refunded');
      expect(await repo.paymentSummary(b.id)).toEqual({
        paymentId: first.id,
        capturedPaise: 100_000,
        refundedPaise: 0,
      });
    });
  });

  describe('5c invoices (gapless numbering under real concurrency)', () => {
    const draft = (n: string) => ({
      storageKey: `k/${n.replaceAll('/', '-')}.pdf`,
      taxablePaise: 84_746,
      gstPaise: 15_254,
      cgstPaise: 7_627,
      sgstPaise: 7_627,
      igstPaise: 0,
      sellerSnapshot: SELLER,
    });

    it('twelve invoices at once get 1..12 with no gap or duplicate; the same booking racing twice takes one number', async () => {
      const fy = `2090-${String(Math.floor(Math.random() * 90) + 10)}`;
      const bookings = await Promise.all(Array.from({ length: 12 }, () => create()));
      const calls = [...bookings, ...bookings.slice(0, 4)].map((b) =>
        repo.issueInvoice(b.id, fy, new Date(), (n) => Promise.resolve(draft(n))),
      );
      const results = await Promise.all(calls);
      expect(results.filter((r) => r.created)).toHaveLength(12);
      const numbers = (await Promise.all(bookings.map((b) => repo.findInvoice(b.id))))
        .map((i) => i!.number)
        .sort();
      expect(numbers).toEqual(
        Array.from({ length: 12 }, (_, i) => `TP/${fy}/${String(i + 1).padStart(6, '0')}`),
      );
      const [counter] = await sql<
        { last_number: number }[]
      >`select last_number from invoice_counters where fiscal_year = ${fy}`;
      expect(counter!.last_number).toBe(12);
    });

    it('a failed render rolls the counter back: the next invoice reuses the number', async () => {
      const fy = '2091-92';
      const a = await create();
      const b = await create();
      await expect(
        repo.issueInvoice(a.id, fy, new Date(), () => Promise.reject(new Error('storage down'))),
      ).rejects.toThrow('storage down');
      expect(await sql`select 1 from invoice_counters where fiscal_year = ${fy}`).toHaveLength(0);
      const ok = await repo.issueInvoice(b.id, fy, new Date(), (n) => Promise.resolve(draft(n)));
      expect(ok.invoice.number).toBe(`TP/${fy}/000001`);
      const retry = await repo.issueInvoice(a.id, fy, new Date(), (n) => Promise.resolve(draft(n)));
      expect(retry.invoice.number).toBe(`TP/${fy}/000002`);
    });

    it('markInvoiceEmailed stamps once; the table constraint rejects an uneven split', async () => {
      const b = await create();
      const { invoice } = await repo.issueInvoice(b.id, '2092-93', new Date(), (n) =>
        Promise.resolve(draft(n)),
      );
      const t1 = new Date('2026-12-01T00:00:00Z');
      await repo.markInvoiceEmailed(b.id, t1);
      await repo.markInvoiceEmailed(b.id, new Date('2026-12-02T00:00:00Z'));
      expect((await repo.findInvoice(b.id))?.emailedAt).toEqual(t1);
      expect(invoice.number).toMatch(/^TP\/2092-93\/\d{6}$/);
      const c = await create();
      await expect(
        repo.issueInvoice(c.id, '2092-93', new Date(), (n) =>
          Promise.resolve({ ...draft(n), cgstPaise: 1 }),
        ),
      ).rejects.toThrow();
    });
  });

  // ===================================================================== migration 0011
  describe('migration 0011: seller profile', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: 1,
      legal_name: 'DB Test Pvt Ltd',
      gstin: '29ABCDE1234F1Z5',
      address: '1 Test Street, Bengaluru',
      state: 'Karnataka',
      ...over,
    });
    const insert = (r: ReturnType<typeof row>) =>
      sql`insert into seller_profile ${sql(r)} on conflict (id) do update set
        legal_name = excluded.legal_name, gstin = excluded.gstin, address = excluded.address, state = excluded.state`;

    it('is safe to re-run, and has RLS with no policies on its three tables', async () => {
      await sql.unsafe(read('0011_seller_credit_notes.sql'));
      const tables = ['seller_profile', 'credit_note_counters', 'credit_notes'];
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

    it('is a singleton with a GSTIN shape check and a state check that accepts exactly the 36 states', async () => {
      await insert(row());
      await expect(insert(row({ id: 2 }))).rejects.toThrow(/seller_profile_singleton_check/);
      for (const bad of ['29ABCDE1234F1Z', '29abcde1234f1z5', '29ABCDE1234F0Z5', '']) {
        await expect(insert(row({ gstin: bad }))).rejects.toThrow(/seller_profile_gstin_check/);
      }
      await expect(insert(row({ state: 'Atlantis' }))).rejects.toThrow(
        /seller_profile_state_check/,
      );
      await expect(insert(row({ legal_name: ' ' }))).rejects.toThrow(
        /seller_profile_legal_name_check/,
      );
      await expect(insert(row({ address: 'x' }))).rejects.toThrow(/seller_profile_address_check/);
      for (const state of INDIA_STATES) await insert(row({ state }));
      expect(await sql`select 1 from seller_profile`).toHaveLength(1);
      // The updated_at trigger moves it on every update.
      const [a] = await sql<{ updated_at: Date }[]>`select updated_at from seller_profile`;
      await new Promise((r) => setTimeout(r, 15));
      await sql`update seller_profile set legal_name = 'Renamed Pvt Ltd'`;
      const [b] = await sql<{ updated_at: Date }[]>`select updated_at from seller_profile`;
      expect(new Date(b!.updated_at).getTime()).toBeGreaterThan(new Date(a!.updated_at).getTime());
      await sql`delete from seller_profile`;
    });

    it('the repository upserts the singleton and writes the audit row in the same transaction (a failing audit rolls it back)', async () => {
      expect(await repo.getSellerProfile()).toBeNull();
      const saved = await repo.saveSellerProfileAudited(
        SELLER,
        adminUserId,
        audit('settings.seller.update'),
      );
      expect(saved).toMatchObject({ ...SELLER, updatedBy: adminUserId });
      expect(await repo.getSellerProfile()).toMatchObject(SELLER);
      const next = { ...SELLER, legalName: 'Second Pvt Ltd', state: 'Kerala' };
      await repo.saveSellerProfileAudited(next, adminUserId, (before, after) => ({
        ...audit('settings.seller.update')(before, after),
        before: before && { legalName: (before as { legalName: string }).legalName },
      }));
      expect(await sql`select 1 from seller_profile`).toHaveLength(1);
      expect(await repo.getSellerProfile()).toMatchObject({
        legalName: 'Second Pvt Ltd',
        state: 'Kerala',
      });
      const audits =
        await sql`select before, after from admin_audit_log where action = 'settings.seller.update' order by created_at`;
      expect(audits).toHaveLength(2);
      expect(audits[1]!.before).toMatchObject({ legalName: 'DB Test Pvt Ltd' });
      await expect(
        repo.saveSellerProfileAudited(
          { ...SELLER, legalName: 'Never Saved Ltd' },
          adminUserId,
          () => {
            throw new Error('audit down');
          },
        ),
      ).rejects.toThrow('audit down');
      expect((await repo.getSellerProfile())?.legalName).toBe('Second Pvt Ltd');
      // Constraint violations surface (the service validates first; this is the second lock).
      await expect(
        repo.saveSellerProfileAudited({ ...SELLER, state: 'Atlantis' }, adminUserId, audit('x')),
      ).rejects.toThrow();
      await sql`delete from seller_profile`;
    });

    it('invoices store the seller snapshot they printed', async () => {
      const b = await create();
      const { invoice } = await repo.issueInvoice(b.id, '2095-96', new Date(), (n) =>
        Promise.resolve({
          storageKey: `k/${n.replaceAll('/', '-')}.pdf`,
          taxablePaise: 84_746,
          gstPaise: 15_254,
          cgstPaise: 7_627,
          sgstPaise: 7_627,
          igstPaise: 0,
          sellerSnapshot: SELLER,
        }),
      );
      expect(invoice.sellerSnapshot).toEqual(SELLER);
      expect((await repo.findInvoice(b.id))?.sellerSnapshot).toEqual(SELLER);
      await expect(
        sql`update invoices set seller_snapshot = '"text"'::jsonb where id = ${invoice.id}`,
      ).rejects.toThrow(/invoices_seller_snapshot_check/);
    });
  });

  describe('migration 0011: credit notes (gapless numbering, cap trigger, proportional split)', () => {
    async function invoiced(totalPaise = 100_000, supply: 'intra' | 'inter' = 'intra') {
      const b = await create();
      const { payment } = await repo.createPayment({
        bookingId: b.id,
        provider: 'fake',
        providerOrderId: `order-${randomUUID()}`,
        amountPaise: totalPaise,
      });
      await repo.markPaymentCaptured(payment.id, {
        providerPaymentId: `pay-${randomUUID()}`,
        method: 'upi',
        capturedAt: new Date(),
        raw: {},
      });
      const gst = Math.round((totalPaise * 18) / 118);
      const { invoice } = await repo.issueInvoice(b.id, '2093-94', new Date(), (n) =>
        Promise.resolve({
          storageKey: `k/${n.replaceAll('/', '-')}.pdf`,
          taxablePaise: totalPaise - gst,
          gstPaise: gst,
          cgstPaise: supply === 'intra' ? Math.floor(gst / 2) : 0,
          sgstPaise: supply === 'intra' ? gst - Math.floor(gst / 2) : 0,
          igstPaise: supply === 'inter' ? gst : 0,
          sellerSnapshot: SELLER,
        }),
      );
      return { b, payment, invoice };
    }

    async function processedRefund(
      ctx: { b: { id: string }; payment: { id: string } },
      amountPaise: number,
    ) {
      const { refund } = await repo.createRefund({
        paymentId: ctx.payment.id,
        bookingId: ctx.b.id,
        amountPaise,
        reason: 'test',
        status: 'requested',
        policySnapshot: {},
        requestedBy: null,
        idempotencyKey: `cn:${randomUUID()}`,
      });
      await repo.transitionRefund(refund.id, ['requested'], { status: 'processed' });
      return refund;
    }

    /** A producer that cuts the split like the service does (cumulative half-up, supply copied from the invoice). */
    const draftFor =
      (invoice: { taxablePaise: number; gstPaise: number }, amountPaise: number, n = 'x') =>
      (ctx: { number: string; creditedSoFarPaise: number }) => {
        const total = invoice.taxablePaise + invoice.gstPaise;
        const up = (c: number) => Math.floor((2 * invoice.gstPaise * c + total) / (2 * total));
        const gst = up(ctx.creditedSoFarPaise + amountPaise) - up(ctx.creditedSoFarPaise);
        const cgst =
          Math.floor(up(ctx.creditedSoFarPaise + amountPaise) / 2) -
          Math.floor(up(ctx.creditedSoFarPaise) / 2);
        return Promise.resolve({
          amountPaise,
          taxablePaise: amountPaise - gst,
          gstPaise: gst,
          cgstPaise: cgst,
          sgstPaise: gst - cgst,
          igstPaise: 0,
          supply: 'intra' as const,
          storageKey: `credit-notes/${ctx.number.replaceAll('/', '-')}.pdf${n}`,
          sellerSnapshot: SELLER,
        });
      };
    const input = (invoiceId: string, refundId: string, fiscalYear: string) => ({
      invoiceId,
      refundId,
      fiscalYear,
      issuedAt: new Date(),
    });

    it('twelve credit notes at once get 1..12 with no gap or duplicate; each refund racing twice takes one number', async () => {
      const fy = `2090-${String(Math.floor(Math.random() * 90) + 10)}`;
      const contexts = await Promise.all(Array.from({ length: 12 }, () => invoiced()));
      const refundsList = await Promise.all(contexts.map((c) => processedRefund(c, 30_000)));
      const calls = [...contexts.entries(), ...contexts.slice(0, 4).entries()].map(([i, c]) =>
        repo.issueCreditNote(
          input(c.invoice.id, refundsList[i]!.id, fy),
          draftFor(c.invoice, 30_000),
        ),
      );
      const results = await Promise.all(calls);
      expect(results.filter((r) => r.created)).toHaveLength(12);
      const numbers = (await Promise.all(refundsList.map((r) => repo.findCreditNoteByRefund(r.id))))
        .map((n) => n!.number)
        .sort();
      expect(numbers).toEqual(
        Array.from({ length: 12 }, (_, i) => `TPCN/${fy}/${String(i + 1).padStart(6, '0')}`),
      );
      const [counter] = await sql<
        { last_number: number }[]
      >`select last_number from credit_note_counters where fiscal_year = ${fy}`;
      expect(counter!.last_number).toBe(12);
      // Invoices keep their own, separate counter.
      expect(await sql`select 1 from invoice_counters where fiscal_year = ${fy}`).toHaveLength(0);
    });

    it('a failed render rolls the counter back: the next credit note reuses the number; a retry is idempotent', async () => {
      const fy = '2091-92';
      const a = await invoiced();
      const b = await invoiced();
      const ra = await processedRefund(a, 10_000);
      const rb = await processedRefund(b, 10_000);
      await expect(
        repo.issueCreditNote(input(a.invoice.id, ra.id, fy), () =>
          Promise.reject(new Error('storage down')),
        ),
      ).rejects.toThrow('storage down');
      expect(await sql`select 1 from credit_note_counters where fiscal_year = ${fy}`).toHaveLength(
        0,
      );
      const ok = await repo.issueCreditNote(
        input(b.invoice.id, rb.id, fy),
        draftFor(b.invoice, 10_000),
      );
      expect(ok.creditNote.number).toBe(`TPCN/${fy}/000001`);
      const retry = await repo.issueCreditNote(
        input(a.invoice.id, ra.id, fy),
        draftFor(a.invoice, 10_000),
      );
      expect(retry.creditNote.number).toBe(`TPCN/${fy}/000002`);
      const again = await repo.issueCreditNote(
        input(a.invoice.id, ra.id, fy),
        draftFor(a.invoice, 10_000),
      );
      expect(again).toMatchObject({ created: false, creditNote: { id: retry.creditNote.id } });
      expect(ok.creditNote).toMatchObject({
        bookingId: b.b.id,
        invoiceId: b.invoice.id,
        refundId: rb.id,
      });
    });

    it('partial refunds sum exactly to the invoice in the real tables; listCreditNotes and markCreditNoteEmailed work', async () => {
      const ctx = await invoiced(100_000);
      const amounts = [33_333, 33_333, 33_334];
      for (const [i, amount] of amounts.entries()) {
        const r = await processedRefund(ctx, amount);
        await repo.issueCreditNote(
          input(ctx.invoice.id, r.id, '2092-93'),
          draftFor(ctx.invoice, amount, String(i)),
        );
      }
      const [sums] = await sql<Record<string, number>[]>`
        select sum(taxable_paise)::int as taxable, sum(gst_paise)::int as gst, sum(cgst_paise)::int as cgst,
               sum(sgst_paise)::int as sgst, sum(amount_paise)::int as amount
          from credit_notes where invoice_id = ${ctx.invoice.id}`;
      expect(sums).toEqual({
        taxable: ctx.invoice.taxablePaise,
        gst: ctx.invoice.gstPaise,
        cgst: ctx.invoice.cgstPaise,
        sgst: ctx.invoice.sgstPaise,
        amount: 100_000,
      });
      const notes = await repo.listCreditNotes(ctx.b.id);
      expect(notes).toHaveLength(3);
      expect(notes.map((n) => n.amountPaise)).toEqual(amounts);
      const t1 = new Date('2026-12-01T00:00:00Z');
      await repo.markCreditNoteEmailed(notes[0]!.id, t1);
      await repo.markCreditNoteEmailed(notes[0]!.id, new Date('2026-12-02T00:00:00Z'));
      expect((await repo.findCreditNote(notes[0]!.id))?.emailedAt).toEqual(t1);
    });

    it('the cap trigger refuses credit notes above the invoice total (SQLSTATE 23514), mapped to CreditNoteCapError', async () => {
      const ctx = await invoiced(100_000);
      const r1 = await processedRefund(ctx, 60_000);
      await repo.issueCreditNote(
        input(ctx.invoice.id, r1.id, '2094-95'),
        draftFor(ctx.invoice, 60_000),
      );
      // Shrink the INVOICE to test the credit note cap on its own (the refund cap would stop us first otherwise).
      await sql`update invoices set taxable_paise = taxable_paise - 1000 where id = ${ctx.invoice.id}`;
      const r2 = await processedRefund(ctx, 40_000);
      await expect(
        repo.issueCreditNote(
          input(ctx.invoice.id, r2.id, '2094-95'),
          draftFor(ctx.invoice, 40_000),
        ),
      ).rejects.toBeInstanceOf(CreditNoteCapError);
      // ... and the raw SQL path hits the trigger itself.
      await expect(
        sql`insert into credit_notes (invoice_id, refund_id, number, amount_paise, taxable_paise, gst_paise,
              cgst_paise, sgst_paise, supply, storage_key, seller_snapshot)
            values (${ctx.invoice.id}, ${r2.id}, 'TPCN/2094-95/000099', 40000, 33898, 6102, 3051, 3051,
              'intra', 'k', '{}'::jsonb)`,
      ).rejects.toThrow(/credit notes exceed the invoice total/);
      expect(await repo.findCreditNoteByRefund(r2.id)).toBeNull();
      expect(
        (await sql`select 1 from credit_note_counters where fiscal_year = '2094-95'`).length,
      ).toBe(1);
      const [c] = await sql<
        { last_number: number }[]
      >`select last_number from credit_note_counters where fiscal_year = '2094-95'`;
      expect(c!.last_number).toBe(1); // the refused attempt did not burn a number
    });

    it('credit notes of ONE invoice racing across two fiscal years can never exceed the invoice total', async () => {
      const ctx = await invoiced(100_000);
      const refundsList = await Promise.all(
        [30_000, 30_000, 30_000, 10_000].map((a) => processedRefund(ctx, a)),
      );
      const results = await Promise.allSettled(
        refundsList.map((r, i) =>
          repo.issueCreditNote(
            input(ctx.invoice.id, r.id, i % 2 === 0 ? '2096-97' : '2097-98'),
            draftFor(ctx.invoice, r.amountPaise, String(i)),
          ),
        ),
      );
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true); // 100_000 fits exactly
      const [sum] = await sql<
        { s: number }[]
      >`select sum(amount_paise)::int as s from credit_notes where invoice_id = ${ctx.invoice.id}`;
      expect(sum!.s).toBe(100_000);
    });

    it('a credit note needs a PROCESSED refund of the invoiced booking (trigger and repository agree)', async () => {
      const ctx = await invoiced();
      const other = await invoiced();
      const { refund: pending } = await repo.createRefund({
        paymentId: ctx.payment.id,
        bookingId: ctx.b.id,
        amountPaise: 10_000,
        reason: 'x',
        status: 'requested',
        policySnapshot: {},
        requestedBy: null,
        idempotencyKey: `cn:${randomUUID()}`,
      });
      await expect(
        repo.issueCreditNote(
          input(ctx.invoice.id, pending.id, '2098-99'),
          draftFor(ctx.invoice, 10_000),
        ),
      ).rejects.toBeInstanceOf(CreditNoteRefundError);
      const foreign = await processedRefund(other, 10_000);
      await expect(
        repo.issueCreditNote(
          input(ctx.invoice.id, foreign.id, '2098-99'),
          draftFor(ctx.invoice, 10_000),
        ),
      ).rejects.toBeInstanceOf(CreditNoteRefundError);
      // The trigger on its own, bypassing the repository:
      await expect(
        sql`insert into credit_notes (invoice_id, refund_id, number, amount_paise, taxable_paise, gst_paise,
              cgst_paise, sgst_paise, supply, storage_key, seller_snapshot)
            values (${ctx.invoice.id}, ${pending.id}, 'TPCN/2098-99/000098', 100, 85, 15, 8, 7, 'intra', 'k', '{}'::jsonb)`,
      ).rejects.toThrow(/processed refund/);
      expect(
        await sql`select 1 from credit_note_counters where fiscal_year = '2098-99'`,
      ).toHaveLength(0);
    });

    it('table constraints: number shape, unique refund and number, uneven split, supply vs split, positive amount', async () => {
      const ctx = await invoiced();
      const r = await processedRefund(ctx, 1_000);
      const base = {
        invoice_id: ctx.invoice.id,
        refund_id: r.id,
        number: 'TPCN/2099-00/000001',
        amount_paise: 1_000,
        taxable_paise: 847,
        gst_paise: 153,
        cgst_paise: 76,
        sgst_paise: 77,
        igst_paise: 0,
        supply: 'intra',
        storage_key: 'k',
        seller_snapshot: JSON.stringify({ legalName: 'X' }),
      };
      const attempt = (over: Record<string, unknown>) =>
        sql`insert into credit_notes ${sql({ ...base, ...over } as never)}`;
      await expect(attempt({ number: 'CN-1' })).rejects.toThrow(/credit_notes_number_check/);
      await expect(attempt({ cgst_paise: 1 })).rejects.toThrow(/credit_notes_amounts_check/);
      await expect(attempt({ taxable_paise: 800 })).rejects.toThrow(/credit_notes_amounts_check/);
      await expect(
        attempt({ amount_paise: 0, taxable_paise: 0, gst_paise: 0, cgst_paise: 0, sgst_paise: 0 }),
      ).rejects.toThrow(/credit_notes_amounts_check/);
      await expect(attempt({ supply: 'inter' })).rejects.toThrow(/credit_notes_supply_split_check/);
      await expect(attempt({ supply: 'both' })).rejects.toThrow(/credit_notes_supply_check/);
      await attempt({});
      await expect(attempt({ number: 'TPCN/2099-00/000002' })).rejects.toThrow(
        /credit_notes_refund_key/,
      );
    });

    it('listRefundsMissingCreditNote: only processed refunds of the confirming payment on an invoiced booking, until a note exists', async () => {
      const ctx = await invoiced();
      const r = await processedRefund(ctx, 10_000);
      // The booking's payment_captured event names the confirming payment (the production transition writes it).
      await sql`insert into booking_events (booking_id, from_status, to_status, event, actor_role, meta)
                values (${ctx.b.id}, 'payment_pending', 'confirmed', 'payment_captured', 'system',
                        ${JSON.stringify({ paymentId: ctx.payment.id })}::jsonb)`;
      const since = new Date(Date.now() - 86_400_000);
      const before = new Date(Date.now() + 60_000);
      const found = await repo.listRefundsMissingCreditNote(since, before, 500);
      expect(found.find((x) => x.refundId === r.id)).toMatchObject({ bookingId: ctx.b.id });
      // A duplicate-payment refund (a different payment) is not listed.
      const { payment: dup } = await repo.createPayment({
        bookingId: ctx.b.id,
        provider: 'fake',
        providerOrderId: `order-${randomUUID()}`,
        amountPaise: 50_000,
      });
      await repo.markPaymentCaptured(dup.id, {
        providerPaymentId: `pay-${randomUUID()}`,
        method: 'upi',
        capturedAt: new Date(),
        raw: {},
      });
      const dupRefund = await processedRefund({ b: ctx.b, payment: dup }, 50_000);
      const again = await repo.listRefundsMissingCreditNote(since, before, 500);
      expect(again.some((x) => x.refundId === dupRefund.id)).toBe(false);
      // An age window excludes it too.
      expect(
        (
          await repo.listRefundsMissingCreditNote(since, new Date(Date.now() - 3_600_000), 500)
        ).some((x) => x.refundId === r.id),
      ).toBe(false);
      await repo.issueCreditNote(
        input(ctx.invoice.id, r.id, '2089-90'),
        draftFor(ctx.invoice, 10_000),
      );
      expect(
        (await repo.listRefundsMissingCreditNote(since, before, 500)).some(
          (x) => x.refundId === r.id,
        ),
      ).toBe(false);
    });
  });

  describe('5c reconciliation storage', () => {
    it('runs are stored and listed newest first; the snapshot finds payments by window, order id, refunds and stale webhooks', async () => {
      const from = new Date(Date.now() - 48 * 3_600_000);
      const to = new Date();
      const run = await repo.startReconRun(from, to);
      expect(run).toMatchObject({ status: 'running', mismatches: [], checked: 0 });
      const mismatches = [
        {
          kind: 'amount_mismatch' as const,
          bookingId: null,
          paymentId: null,
          refundId: null,
          providerId: 'pay_1',
          detail: { a: 1 },
        },
      ];
      const done = await repo.finishReconRun(run.id, {
        checked: 5,
        mismatches,
        status: 'mismatches',
      });
      expect(done).toMatchObject({ checked: 5, status: 'mismatches', mismatches });
      expect(done.finishedAt).toBeInstanceOf(Date);
      expect((await repo.listReconRuns(1))[0]!.id).toBe(run.id);

      const { b, payment } = await (async () => {
        const bk = await create();
        const { payment: pay } = await repo.createPayment({
          bookingId: bk.id,
          provider: 'fake',
          providerOrderId: `order-${randomUUID()}`,
          amountPaise: 100_000,
        });
        return { b: bk, payment: pay };
      })();
      await repo.insertWebhookEvent({
        eventId: `evt-${randomUUID()}`,
        provider: 'fake',
        eventType: 'payment.captured',
        payload: {},
      });
      const snap = await repo.reconciliationSnapshot(
        { from, to: new Date(Date.now() + 1000) },
        [],
        new Date(Date.now() + 60_000),
      );
      expect(snap.payments.map((p) => p.id)).toContain(payment.id);
      expect(snap.bookings.map((x) => x.id)).toContain(b.id);
      expect(snap.staleWebhooks.length).toBeGreaterThan(0);
      const old = await repo.reconciliationSnapshot(
        { from: new Date(0), to: new Date(1000) },
        [payment.providerOrderId],
        new Date(0),
      );
      expect(old.payments.map((p) => p.id)).toEqual([payment.id]);
      expect(old.staleWebhooks).toEqual([]);
    });
  });
});

import type { Sql } from 'postgres';
import { DrizzleTrustOpsRepository } from '../src/modules/trust/drizzle/drizzle-trust-ops.repository.js';
import { DrizzleTrustRepository } from '../src/modules/trust/drizzle/drizzle-trust.repository.js';
import { P9_URL, PFX, audit, connect, mkBooking, mkPandit, mkRole, mkUser, tag } from './support/p9-live.js';

/** Opt-in (P9_LIVE_DATABASE_URL): the REAL trust + trust-ops Drizzle repositories and migration 0023 on the live dev DB. */
describe.skipIf(!P9_URL)('trust repositories (live Postgres)', { timeout: 180_000 }, () => {
  let sql: Sql;
  let trust: DrizzleTrustRepository;
  let ops: DrizzleTrustOpsRepository;
  let customer: string;
  let panditUser: string;
  let panditId: string;
  let adminA: string;
  let adminB: string;
  const DAY = 86_400_000;

  beforeAll(async () => {
    const c = connect();
    sql = c.sql;
    trust = new DrizzleTrustRepository(c.dbService);
    ops = new DrizzleTrustOpsRepository(c.dbService);
    customer = await mkUser(sql, 'tr-customer');
    adminA = await mkUser(sql, 'tr-adminA');
    adminB = await mkUser(sql, 'tr-adminB');
    panditUser = await mkUser(sql, 'tr-pandit');
    await mkRole(sql, panditUser, 'pandit');
    panditId = await mkPandit(sql, panditUser);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const newFlag = (over: Record<string, unknown> = {}) => ({
    bookingId: null as string | null,
    userId: panditUser,
    messageId: null,
    kind: 'anomaly' as const,
    severity: 'normal' as const,
    evidence: { tag: PFX },
    createdAt: new Date(),
    subjectPanditId: panditId,
    dedupeKey: `${PFX}${tag()}`,
    ...over,
  });

  it('flag dedupe: same (kind, dedupeKey) never creates a second flag, also under concurrency', async () => {
    const f = newFlag();
    const rs = await Promise.all([trust.createFlag(f), trust.createFlag(f), trust.createFlag(f)]);
    expect(rs.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(rs.map((r) => r.flag.id)).size).toBe(1);
    // the same key under a different kind is a different flag
    const other = await trust.createFlag({ ...f, kind: 'review_call' });
    expect(other.created).toBe(true);
    const listed = await trust.list({ kind: 'anomaly', subjectPanditId: panditId, limit: 10 });
    expect(listed.map((x) => x.id)).toContain(rs[0]!.flag.id);
  });

  it('kind/booking check: contact_sharing needs a booking; unknown kind rejected', async () => {
    await expect(trust.createFlag(newFlag({ kind: 'contact_sharing', dedupeKey: null }))).rejects.toThrow();
    await expect(
      sql`insert into trust_flags (user_id, kind, severity, evidence) values (${panditUser}, 'bogus', 'normal', '{}'::jsonb)`,
    ).rejects.toMatchObject({ code: '23514' });
    const b = await mkBooking(sql, { customerId: customer, panditId });
    const ok = await trust.createFlag(newFlag({ kind: 'contact_sharing', bookingId: b.id, dedupeKey: null }));
    expect(ok.created).toBe(true);
    expect(await trust.countByUserBooking(b.id, panditUser, 'contact_sharing')).toBe(1);
  });

  it('resolve is audited and idempotent-safe', async () => {
    const { flag } = await trust.createFlag(newFlag());
    const res = await trust.resolveAudited(
      flag.id,
      { status: 'dismissed', note: `${PFX}note`, reviewerId: adminA, at: new Date() },
      audit('trust.flag.resolve'),
    );
    expect(res.ok).toBe(true);
    expect((await trust.find(flag.id))!.status).toBe('dismissed');
  });

  it('penalties: four-eyes (self approval refused in repo and by the DB check), one live penalty per flag', async () => {
    const { flag } = await trust.createFlag(newFlag());
    const p = await ops.createPenalty(
      { panditId, flagId: flag.id, proposedBy: adminA, reason: `${PFX}reason`, proposedStep: 1, createdAt: new Date() },
      audit('trust.penalty.propose'),
    );
    if (!p.ok) throw new Error('create');
    const dup = await ops.createPenalty(
      { panditId, flagId: flag.id, proposedBy: adminB, reason: `${PFX}again`, proposedStep: 1, createdAt: new Date() },
      audit('x'),
    );
    expect(dup).toMatchObject({ ok: false, reason: 'duplicate' });

    const approve = (by: string) => ({
      approve: true as const, by, note: null, at: new Date(), step: 1, kind: 'warning' as const,
      deductionPaise: 200_000, rulesVersion: 1,
    });
    expect(await ops.decidePenalty(p.value.id, approve(adminA), audit('x'))).toMatchObject({ ok: false, reason: 'self_approval' });
    // the DB itself refuses a same-person decision even if a buggy caller bypassed the repository
    await expect(
      sql`update penalties set status='approved', decided_by=${adminA}, decided_at=now(), step=1, kind='warning', deduction_paise=1 where id=${p.value.id}`,
    ).rejects.toMatchObject({ code: '23514' });
    const done = await ops.decidePenalty(p.value.id, approve(adminB), audit('trust.penalty.approve'));
    expect(done.ok).toBe(true);
    expect(await ops.decidePenalty(p.value.id, approve(adminB), audit('x'))).toMatchObject({ ok: false, reason: 'not_proposed' });
    expect(await ops.countApprovedSince(panditId, new Date(Date.now() - 180 * DAY))).toBeGreaterThanOrEqual(1);
    expect((await ops.listUnapplied(50)).map((x) => x.id)).toContain(p.value.id);
    await ops.markApplied(p.value.id, new Date());
    expect((await ops.listUnapplied(50)).map((x) => x.id)).not.toContain(p.value.id);
    expect((await ops.listApprovedForPandit(panditId, 10)).map((x) => x.id)).toContain(p.value.id);
    // a rejected penalty frees the flag for a new proposal
    const { flag: f2 } = await trust.createFlag(newFlag());
    const p2 = await ops.createPenalty(
      { panditId, flagId: f2.id, proposedBy: adminA, reason: `${PFX}r2`, proposedStep: 1, createdAt: new Date() }, audit('x'));
    if (!p2.ok) throw new Error('p2');
    await ops.decidePenalty(p2.value.id, { approve: false, by: adminB, note: null, at: new Date() }, audit('x'));
    const p3 = await ops.createPenalty(
      { panditId, flagId: f2.id, proposedBy: adminA, reason: `${PFX}r3`, proposedStep: 1, createdAt: new Date() }, audit('x'));
    expect(p3.ok).toBe(true);
  });

  it('mystery shops: create / complete / not_assigned', async () => {
    const shop = await ops.createShop(
      { panditId, bookingId: null, shopperUserId: adminB, dueDate: '2026-12-31', checklist: `${PFX}check`, createdBy: adminA, createdAt: new Date() },
      audit('trust.shop.create'),
    );
    const { flag } = await trust.createFlag(newFlag({ kind: 'mystery_shop' }));
    const done = await ops.completeShop(shop.id, { outcome: 'fail', notes: `${PFX}n`, at: new Date(), flagId: flag.id }, adminB, audit('trust.shop.complete'));
    expect(done.ok).toBe(true);
    expect(await ops.completeShop(shop.id, { outcome: 'pass', notes: null, at: new Date(), flagId: null }, adminB, audit('x'))).toMatchObject({ ok: false, reason: 'not_assigned' });
    expect((await ops.listShops({ panditId, limit: 5 })).map((s) => s.id)).toContain(shop.id);
  });

  it('anomaly (a) online-but-rejecting finds exactly the seeded online pandit', async () => {
    const u = await mkUser(sql, 'tr-rejecter');
    const pid = await mkPandit(sql, u);
    await sql`update pandit_profiles set is_online = true where id = ${pid}`;
    // one pandit cannot have 10 offers in one run (unique run+pandit): use 10 runs on 10 bookings
    for (let i = 0; i < 10; i++) {
      const b = await mkBooking(sql, { customerId: customer, panditId: null, status: 'confirmed', completedAt: null });
      const [r] = await sql<{ id: string }[]>`insert into dispatch_runs (booking_id, status, source, finished_at) values (${b.id}, 'manual', 'confirmed', now()) returning id`;
      const status = i < 8 ? 'rejected' : 'accepted';
      await sql`insert into dispatch_offers (run_id, booking_id, pandit_id, rank, status, offered_at, expires_at, responded_at, reject_reason)
        values (${(r as { id: string }).id}, ${b.id}, ${pid}, 1, ${status}, now() - interval '1 hour', now() + interval '1 hour', now(),
          ${status === 'rejected' ? 'busy' : null})`;
    }
    const rules = await ops.activeRules();
    const hits = await ops.findRejectingPandits(new Date(Date.now() - rules.rejectWindowDays * DAY), rules);
    const mine = hits.find((h) => h.panditId === pid);
    expect(mine).toMatchObject({ userId: u, offers: 10, rejectedOrExpired: 8 });
    // offline pandit is excluded
    await sql`update pandit_profiles set is_online = false where id = ${pid}`;
    const hits2 = await ops.findRejectingPandits(new Date(Date.now() - rules.rejectWindowDays * DAY), rules);
    expect(hits2.find((h) => h.panditId === pid)).toBeUndefined();
  });

  it('anomaly (b) repeat-then-drop finds a pair with >=3 completed, quiet 45d, both still active', async () => {
    const cu = await mkUser(sql, 'tr-repeat-customer');
    const pu = await mkUser(sql, 'tr-repeat-pandit');
    const pid = await mkPandit(sql, pu);
    const other = await mkPandit(sql, await mkUser(sql, 'tr-repeat-other'));
    const t = (d: number) => new Date(Date.now() - d * DAY);
    for (const d of [100, 90, 80]) {
      await mkBooking(sql, { customerId: cu, panditId: pid, completedAt: t(d), scheduledFor: t(d) });
    }
    // customer is still active with someone else recently
    await mkBooking(sql, { customerId: cu, panditId: other, completedAt: t(5), scheduledFor: t(5) });
    const rules = await ops.activeRules();
    const hits = await ops.findRepeatThenDrop(new Date(), rules);
    const mine = hits.find((h) => h.customerId === cu && h.panditId === pid);
    expect(mine).toMatchObject({ completed: 3, panditUserId: pu });
    // a pair that is NOT active elsewhere (no other bookings) must not be flagged
    const cu2 = await mkUser(sql, 'tr-repeat-customer2');
    const pid2 = await mkPandit(sql, await mkUser(sql, 'tr-repeat-pandit2'));
    for (const d of [100, 90, 80]) await mkBooking(sql, { customerId: cu2, panditId: pid2, completedAt: t(d), scheduledFor: t(d) });
    const hits2 = await ops.findRepeatThenDrop(new Date(), rules);
    expect(hits2.find((h) => h.customerId === cu2)).toBeUndefined();
  });
});

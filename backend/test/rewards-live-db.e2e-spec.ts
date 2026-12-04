import type { Sql } from 'postgres';
import { DrizzleRewardsRepository } from '../src/modules/rewards/drizzle/drizzle-rewards.repository.js';
import { P9_URL, PFX, connect, mkBooking, mkPandit, mkUser, tag } from './support/p9-live.js';

/** Opt-in (P9_LIVE_DATABASE_URL): the REAL Drizzle rewards repository + migration 0024 on the live dev DB. */
describe.skipIf(!P9_URL)('rewards repository (live Postgres)', { timeout: 120_000 }, () => {
  let sql: Sql;
  let repo: DrizzleRewardsRepository;
  let user: string;
  let admin: string;

  beforeAll(async () => {
    const c = connect();
    sql = c.sql;
    repo = new DrizzleRewardsRepository(c.dbService);
    user = await mkUser(sql, 'rw-user');
    admin = await mkUser(sql, 'rw-admin');
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const entry = (points: number, refId: string, reason: 'review' | 'admin_adjustment' = 'review', refType: 'review' | 'admin' = 'review') => ({
    userId: user, points, reason, refType, refId, note: `${PFX}n`, actorUserId: null,
  });

  it('loyalty ledger is idempotent on (reason, refType, refId), also concurrently; balance is the sum', async () => {
    const ref = `${PFX}${tag()}`;
    const rs = await Promise.all([repo.insertLedger(entry(50, ref)), repo.insertLedger(entry(50, ref)), repo.insertLedger(entry(50, ref))]);
    expect(rs.filter(Boolean)).toHaveLength(1);
    expect(await repo.balance(user)).toBe(50);
    expect(await repo.insertLedger(entry(70, `${PFX}${tag()}`))).toBe(true);
    expect(await repo.balance(user)).toBe(120);
    const hist = await repo.listLedger(user, { limit: 10 });
    expect(hist.map((h) => h.points).sort((a, b) => a - b)).toEqual([50, 70]);
  });

  it('append-only: update, delete and truncate are blocked by the trigger', async () => {
    await expect(sql`update loyalty_ledger set points = 1 where user_id = ${user}`).rejects.toThrow();
    await expect(sql`delete from loyalty_ledger where user_id = ${user}`).rejects.toThrow();
    await expect(sql`truncate loyalty_ledger`).rejects.toThrow();
    expect(await repo.balance(user)).toBe(120);
  });

  it('zero-point rows are refused, adjustments (audited) go in with a mandatory reason shape', async () => {
    await expect(repo.insertLedger(entry(0, `${PFX}${tag()}`))).rejects.toThrow();
    const ok = await repo.insertLedgerAudited(
      { userId: user, points: -20, reason: 'admin_adjustment', refType: 'admin', refId: `${PFX}${tag()}`, note: `${PFX}adj`, actorUserId: admin },
      { actorId: admin, action: 'rewards.loyalty.adjust', targetType: 'user', targetId: user, before: null, after: { points: -20 }, requestId: `${PFX}req`, ip: '203.0.113.9' },
    );
    expect(ok).toBe(true);
    expect(await repo.balance(user)).toBe(100);
  });

  it('referral code is stable, referral insert unique per referee, first-booking lookup', async () => {
    const code = await repo.getOrCreateCode(user, () => `P${Array.from({ length: 7 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("")}`);
    expect(await repo.getOrCreateCode(user, () => 'ZZZZZZZZ')).toBe(code);
    expect(await repo.findCodeOwner(code)).toBe(user);
    const referee = await mkUser(sql, 'rw-referee');
    const r = await repo.insertReferral({ referrerId: user, refereeId: referee, code, appliedAt: new Date() });
    expect(r).not.toBeNull();
    expect(await repo.insertReferral({ referrerId: user, refereeId: referee, code, appliedAt: new Date() })).toBeNull();
    expect((await repo.findReferralByReferee(referee))!.status).toBe('pending');
    expect(await repo.userHasBooking(referee)).toBe(false);
    const pu = await mkPandit(sql, await mkUser(sql, 'rw-pandit'));
    const bk = await mkBooking(sql, { customerId: referee, panditId: pu });
    expect(await repo.userHasBooking(referee)).toBe(true);
    const first = await repo.firstCompletedBookingOf(referee);
    expect(first).toMatchObject({ bookingId: bk.id, taxablePaise: 100_000 });
    const pend = await repo.pendingReferralsWithCompletedBooking(200);
    expect(pend.map((p) => p.referral.refereeId)).toContain(referee);
    expect(await repo.markReferralRewarded(r!.id, bk.id, new Date())).toBe(true);
    expect(await repo.markReferralRewarded(r!.id, bk.id, new Date())).toBe(false);
    expect((await repo.referralStats(user)).rewarded).toBe(1);
  });

  it('milestones: unique per (pandit, tier); counts come from completed bookings', async () => {
    const pu = await mkUser(sql, 'rw-pandit2');
    const pid = await mkPandit(sql, pu);
    const cust = await mkUser(sql, 'rw-cust2');
    for (let i = 0; i < 2; i++) await mkBooking(sql, { customerId: cust, panditId: pid });
    expect(await repo.countCompletedForPandit(pid)).toBe(2);
    expect(await repo.panditUserId(pid)).toBe(pu);
    const tiers = await repo.listTiers({ activeOnly: true });
    expect(tiers.map((t) => t.threshold)).toEqual([25, 100, 250, 500]);
    const m = { panditId: pid, tierId: tiers[0]!.id, threshold: 25, bonusPaise: 0, bonusStatus: 'none' as const, achievedAt: new Date() };
    const a = await Promise.all([repo.insertMilestone(m), repo.insertMilestone(m)]);
    expect(a.filter(Boolean)).toHaveLength(1);
    expect(await repo.listMilestones(pid)).toHaveLength(1);
  });
});

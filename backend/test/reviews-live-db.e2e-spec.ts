import type { Sql } from 'postgres';
import { DrizzleReviewsRepository } from '../src/modules/reviews/drizzle/drizzle-reviews.repository.js';
import type { ReviewCallOutcomeRow } from '../src/db/schema/reviews.js';
import { P9_URL, PFX, audit, connect, mkBooking, mkPandit, mkRole, mkUser } from './support/p9-live.js';

/** Opt-in (P9_LIVE_DATABASE_URL): the REAL Drizzle reviews repository against the live dev DB. Rows tagged `p9-live-`. */
describe.skipIf(!P9_URL)('reviews repository (live Postgres)', { timeout: 120_000 }, () => {
  let sql: Sql;
  let repo: DrizzleReviewsRepository;
  let customer: string;
  let staffA: string;
  let staffB: string;
  let panditId: string;

  beforeAll(async () => {
    const c = connect();
    sql = c.sql;
    repo = new DrizzleReviewsRepository(c.dbService);
    customer = await mkUser(sql, 'rv-customer');
    staffA = await mkUser(sql, 'rv-staffA');
    staffB = await mkUser(sql, 'rv-staffB');
    const pandit = await mkUser(sql, 'rv-pandit');
    await mkRole(sql, pandit, 'pandit');
    panditId = await mkPandit(sql, pandit);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const newReview = async (rating: number) => {
    const b = await mkBooking(sql, { customerId: customer, panditId });
    return {
      booking: b,
      input: { bookingId: b.id, customerId: customer, panditId, rating, tags: ['punctual'], text: `${PFX}text` },
    };
  };

  it('insert bumps rating stats; a second review for the same booking is refused; concurrent inserts create one', async () => {
    const a = await newReview(5);
    const r1 = await repo.insertReview(a.input);
    expect(r1.ok).toBe(true);
    expect(await repo.getStats(panditId)).toMatchObject({ reviewCount: 1, ratingSum: 5, stars: [0, 0, 0, 0, 1] });
    const again = await repo.insertReview(a.input);
    expect(again).toEqual({ ok: false, reason: 'exists' });
    expect((await repo.getStats(panditId)).reviewCount).toBe(1);

    const b = await newReview(2);
    const settled = await Promise.all([repo.insertReview(b.input), repo.insertReview(b.input), repo.insertReview(b.input)]);
    expect(settled.filter((x) => x.ok)).toHaveLength(1);
    expect(await repo.getStats(panditId)).toMatchObject({ reviewCount: 2, ratingSum: 7, stars: [0, 1, 0, 0, 1] });
  });

  it('hide / restore moves the stats both ways (upsert is exact) and audits', async () => {
    const a = await newReview(4);
    const ins = await repo.insertReview(a.input);
    if (!ins.ok) throw new Error('insert');
    const before = await repo.getStats(panditId);
    const hid = await repo.setReviewStatus(ins.review.id, 'hidden', {
      actorId: staffA,
      reason: `${PFX}abuse`,
      at: new Date(),
      audit: audit('review.hide'),
    });
    expect(hid).toMatchObject({ ok: true, changed: true });
    const mid = await repo.getStats(panditId);
    expect(mid.reviewCount).toBe(before.reviewCount - 1);
    expect(mid.ratingSum).toBe(before.ratingSum - 4);
    const same = await repo.setReviewStatus(ins.review.id, 'hidden', {
      actorId: staffA, reason: null, at: new Date(), audit: audit('review.hide'),
    });
    expect(same).toMatchObject({ ok: true, changed: false });
    await repo.setReviewStatus(ins.review.id, 'published', {
      actorId: staffA, reason: null, at: new Date(), audit: audit('review.restore'),
    });
    expect(await repo.getStats(panditId)).toEqual(before);
    const listed = await repo.listPublishedForPandit(panditId, undefined, 10);
    expect(listed.map((x) => x.review.id)).toContain(ins.review.id);
    const [aud] = await sql`select count(*)::int n from admin_audit_log where action = 'review.hide' and ip = '203.0.113.9' and target_type='p9-live'`;
    expect((aud as { n: number }).n).toBeGreaterThan(0);
  });

  it('review-call: ensureCall idempotent, claim is a compare-and-set, outcome rules, 3 attempts -> unreachable', async () => {
    const b = await mkBooking(sql, { customerId: customer, panditId });
    const due = new Date(Date.now() + 3_600_000);
    const e1 = await repo.ensureCall({ bookingId: b.id, customerId: customer, panditId, dueBy: due });
    const e2 = await repo.ensureCall({ bookingId: b.id, customerId: customer, panditId, dueBy: due });
    expect(e1.created).toBe(true);
    expect(e2.created).toBe(false);
    expect(e2.call.id).toBe(e1.call.id);
    const id = e1.call.id;

    const claims = await Promise.all([
      repo.claimCall(id, staffA, 1, new Date()),
      repo.claimCall(id, staffB, 1, new Date()),
      repo.claimCall(id, staffA, 1, new Date()),
    ]);
    const winners = claims.filter((c) => c !== null);
    expect(winners).toHaveLength(1);
    const owner = winners[0]!.assignedTo as string;
    const other = owner === staffA ? staffB : staffA;
    expect(winners[0]!.status).toBe('in_progress');

    const oc = (reached: boolean): ReviewCallOutcomeRow => ({
      at: new Date().toISOString(), by: owner, reached, satisfaction: reached ? 4 : null,
      onTime: reached ? true : null, contactSharedOffPlatform: reached ? false : null,
      askedExtraMoney: reached ? false : null, qualityConcerns: null, notes: `${PFX}note`, scriptVersion: 1,
    });
    expect(await repo.recordOutcome(id, other, oc(true), new Date(), 3)).toEqual({ ok: false, reason: 'not_yours' });
    const un1 = await repo.recordOutcome(id, owner, oc(false), new Date(), 3);
    expect(un1).toMatchObject({ ok: true, call: { status: 'pending', attempts: 1, assignedTo: null } });
    for (const n of [2, 3]) {
      await repo.claimCall(id, staffA, 1, new Date());
      const r = await repo.recordOutcome(id, staffA, { ...oc(false), by: staffA }, new Date(), 3);
      expect(r.ok && r.call.attempts).toBe(n);
    }
    expect((await repo.findCall(id))!.status).toBe('unreachable');
    expect(await repo.claimCall(id, staffA, 1, new Date())).toBeNull(); // no longer pending

    // a reached outcome ends done
    const b2 = await mkBooking(sql, { customerId: customer, panditId });
    const c2 = (await repo.ensureCall({ bookingId: b2.id, customerId: customer, panditId, dueBy: due })).call;
    await repo.claimCall(c2.id, staffB, 1, new Date());
    const done = await repo.recordOutcome(c2.id, staffB, { ...oc(true), by: staffB }, new Date(), 3);
    expect(done).toMatchObject({ ok: true, call: { status: 'done' } });
    expect(await repo.recordOutcome(c2.id, staffB, { ...oc(true), by: staffB }, new Date(), 3)).toEqual({
      ok: false,
      reason: 'not_in_progress',
    });
  });

  it('queue + reconcile reads work (overdue filter, completed-without-call)', async () => {
    const b = await mkBooking(sql, { customerId: customer, panditId });
    const missing = await repo.listCompletedWithoutCall(new Date(Date.now() - 3_600_000), 500);
    expect(missing.map((m) => m.bookingId)).toContain(b.id);
    const awaiting = await repo.listAwaitingReview(new Date(Date.now() - 3_600_000), 500);
    expect(awaiting.map((m) => m.bookingId)).toContain(b.id);
    const q = await repo.listCalls({ status: 'pending', overdueAt: new Date(Date.now() + 7 * 86_400_000), limit: 5 });
    expect(Array.isArray(q)).toBe(true);
    const ctx = await repo.bookingContext(b.id, customer, panditId);
    expect(ctx.bookingCode).toBe(b.code);
  });
});

import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types.js';
import type { BookingsRepository } from '../bookings/repositories/bookings.repository.js';
import type { DeductionInput, DeductionPort } from '../payouts/payout-ports.js';
import { codeOf } from '../pandits/testing/helpers.js';
import { createPanditsKit, type PanditsKit } from '../pandits/testing/kit.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { MysteryShopService } from './mystery-shop.service.js';
import { ladderPlan, ladderStep } from './penalty-ladder.js';
import { PenaltyService } from './penalty.service.js';
import { InMemoryTrustOpsRepository } from './testing/in-memory-trust-ops.js';
import { InMemoryTrustRepository } from './testing/in-memory-trust.js';
import { TrustAnomalyService } from './trust-anomaly.service.js';
import { TrustFlagsService } from './trust-flags.service.js';
import { TrustRulesService } from './trust-rules.service.js';

const DAY = 86_400_000;
const rulesBody = (v: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(v).filter(([k]) => !['version', 'isPlaceholder', 'createdBy', 'createdAt'].includes(k))) as Parameters<TrustRulesService['save']>[1];
const NOW = new Date('2026-12-01T10:00:00.000Z');
const META = { requestId: 'r', ip: '203.0.113.9' };
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

class FakeDeductions implements DeductionPort {
  readonly calls: DeductionInput[] = [];
  createDeduction(input: DeductionInput) {
    const dup = this.calls.some((c) => c.refId === input.refId && c.reason === input.reason);
    if (!dup) this.calls.push(input);
    return Promise.resolve({ applied: !dup });
  }
}

interface World {
  now: Date;
  kit: PanditsKit;
  flagsRepo: InMemoryTrustRepository;
  ops: InMemoryTrustOpsRepository;
  flags: TrustFlagsService;
  deductions: FakeDeductions;
  notified: { userId: string; template: string; data: unknown }[];
  penalties: PenaltyService;
  anomalies: TrustAnomalyService;
  shops: MysteryShopService;
  rules: TrustRulesService;
  proposer: AuthUser;
  approver: AuthUser;
  pandit: { id: string; userId: string };
}

function world(): World {
  const w = { now: NOW } as World;
  const clock = () => w.now;
  w.kit = createPanditsKit();
  w.flagsRepo = new InMemoryTrustRepository();
  w.ops = new InMemoryTrustOpsRepository();
  w.deductions = new FakeDeductions();
  w.notified = [];
  const notifications = {
    notify: (userId: string, template: string, data: unknown) => {
      w.notified.push({ userId, template, data });
      return Promise.resolve('n');
    },
  } as unknown as NotificationsService;
  w.flags = new TrustFlagsService(w.flagsRepo, w.kit.mem.pandits, clock);
  w.penalties = new PenaltyService(
    w.ops,
    w.flagsRepo,
    w.kit.mem.pandits,
    w.kit.verification,
    w.deductions,
    notifications,
    clock,
  );
  w.anomalies = new TrustAnomalyService(w.ops, w.flagsRepo, w.flags, clock);
  const bookings = { findById: (id: string) => Promise.resolve(id === BOOKING ? { id } : null) } as unknown as BookingsRepository;
  w.shops = new MysteryShopService(w.ops, w.kit.mem.pandits, bookings, w.kit.identity.users, w.flags, clock);
  w.rules = new TrustRulesService(w.ops, clock);
  w.proposer = w.kit.adminUser();
  w.approver = w.kit.adminUser();
  const u = w.kit.applicant();
  const p = w.kit.mem.pandits.seed(u.id, { status: 'approved' });
  w.pandit = { id: p.id, userId: u.id };
  return w;
}

const BOOKING = randomUUID();

/** A reviewed flag about the world's pandit. */
async function reviewedFlag(w: World, key: string = randomUUID()) {
  const { flagId } = await w.flags.raise({
    kind: 'review_call',
    userId: w.pandit.userId,
    bookingId: null,
    severity: 'high',
    evidence: { n: 1 },
    dedupeKey: key,
  });
  await w.flagsRepo.resolveAudited(
    flagId,
    { status: 'reviewed', note: null, reviewerId: w.proposer.id, at: w.now },
    () => ({ action: 'x', targetType: 'trust_flag', targetId: flagId, requestId: null, ip: null, before: null, after: null }),
  );
  return flagId;
}

async function approve(w: World, flagId: string) {
  const proposed = await w.penalties.propose(w.proposer, flagId, { reason: 'Took payment off-platform' }, META);
  return w.penalties.decide(w.approver, proposed.id, { decision: 'approve' }, META);
}

describe('TRUST_FLAG_PORT (TrustFlagsService)', () => {
  it('raises a flag without a booking, resolves the subject pandit and is idempotent on (kind, dedupeKey)', async () => {
    const w = world();
    const input = {
      kind: 'review_call' as const,
      userId: w.pandit.userId,
      bookingId: null,
      severity: 'high' as const,
      evidence: { which: 'askedExtraMoney' },
      dedupeKey: 'review-call:1:x',
    };
    const a = await w.flags.raise(input);
    const b = await w.flags.raise(input);
    expect(a.created).toBe(true);
    expect(b).toEqual({ created: false, flagId: a.flagId });
    const flag = await w.flagsRepo.find(a.flagId);
    expect(flag).toMatchObject({ bookingId: null, subjectPanditId: w.pandit.id, kind: 'review_call', severity: 'high' });
    // the same key under another kind is a different flag
    expect((await w.flags.raise({ ...input, kind: 'anomaly' })).created).toBe(true);
  });

  it('a non-pandit user gets a null subject', async () => {
    const w = world();
    const { flagId } = await w.flags.raise({ kind: 'anomaly', userId: randomUUID(), bookingId: null, severity: 'normal', evidence: {}, dedupeKey: 'k' });
    expect((await w.flagsRepo.find(flagId))?.subjectPanditId).toBeNull();
  });

  it('lists by kind and subject', async () => {
    const w = world();
    await reviewedFlag(w, 'a');
    await w.flags.raise({ kind: 'anomaly', userId: w.pandit.userId, bookingId: null, severity: 'normal', evidence: {}, dedupeKey: 'b' });
    expect(await w.flagsRepo.list({ kind: 'anomaly', limit: 10 })).toHaveLength(1);
    expect(await w.flagsRepo.list({ subjectPanditId: w.pandit.id, limit: 10 })).toHaveLength(2);
    expect(await w.flagsRepo.list({ subjectPanditId: randomUUID(), limit: 10 })).toHaveLength(0);
  });
});

describe('penalty ladder (pure)', () => {
  const rules = { penaltyStep1Paise: 200000, penaltyStep2Paise: 500000 };
  it('steps climb with approved penalties and cap at 3', () => {
    expect([0, 1, 2, 3, 9].map(ladderStep)).toEqual([1, 2, 3, 3, 3]);
  });
  it('step plans: warning Rs 2,000, suspension Rs 5,000, deactivation without deduction', () => {
    expect(ladderPlan(1, rules)).toEqual({ step: 1, kind: 'warning', deductionPaise: 200000 });
    expect(ladderPlan(2, rules)).toEqual({ step: 2, kind: 'suspension', deductionPaise: 500000 });
    expect(ladderPlan(3, rules)).toEqual({ step: 3, kind: 'deactivation', deductionPaise: 0 });
  });
});

describe('anomaly jobs', () => {
  const offers = (w: World, panditId: string, userId: string, n: number, bad: number, online = true) => {
    for (let i = 0; i < n; i++) {
      w.ops.offers.push({
        panditId,
        panditUserId: userId,
        online,
        status: i < bad ? (i % 2 ? 'expired' : 'rejected') : 'accepted',
        offeredAt: ago(1 + (i % 5)),
      });
    }
  };

  it('flags an online pandit rejecting >= 70% of >= 10 offers, once per day, counts and ids only', async () => {
    const w = world();
    offers(w, w.pandit.id, w.pandit.userId, 10, 7);
    const run1 = await w.anomalies.run();
    expect(run1.onlineRejecting).toEqual({ found: 1, created: 1 });
    const run2 = await w.anomalies.run();
    expect(run2.onlineRejecting).toEqual({ found: 1, created: 0 });
    const [flag] = await w.flagsRepo.list({ kind: 'anomaly', limit: 10 });
    expect(flag).toMatchObject({ severity: 'normal', bookingId: null, subjectPanditId: w.pandit.id, userId: w.pandit.userId });
    expect(flag!.evidence).toMatchObject({ rule: 'online_rejecting', offers: 10, rejectedOrExpired: 7 });
    expect(Object.values(flag!.evidence).every((v) => typeof v === 'number' || typeof v === 'string')).toBe(true);
  });

  it('does not re-flag the next day while an open flag exists, and does again once it is resolved', async () => {
    const w = world();
    offers(w, w.pandit.id, w.pandit.userId, 10, 8);
    await w.anomalies.run();
    w.now = new Date(NOW.getTime() + DAY);
    // offers shifted into the new window
    for (const o of w.ops.offers) o.offeredAt = new Date(o.offeredAt.getTime() + DAY);
    expect((await w.anomalies.run()).onlineRejecting.created).toBe(0);
    const [open] = await w.flagsRepo.list({ kind: 'anomaly', limit: 5 });
    await w.flagsRepo.resolveAudited(open!.id, { status: 'dismissed', note: null, reviewerId: w.proposer.id, at: w.now }, () => ({
      action: 'x', targetType: 't', targetId: 'i', requestId: null, ip: null, before: null, after: null,
    }));
    expect((await w.anomalies.run()).onlineRejecting.created).toBe(1);
  });

  it.each([
    ['too few offers (9)', 9, 9, true],
    ['ratio just below 70% (6/10)', 10, 6, true],
    ['offline pandit', 10, 10, false],
  ])('does not flag: %s', async (_n, total, bad, online) => {
    const w = world();
    offers(w, w.pandit.id, w.pandit.userId, total, bad, online);
    expect((await w.anomalies.run()).onlineRejecting.found).toBe(0);
  });

  it('ignores offers older than the window and still-open / cancelled offers', async () => {
    const w = world();
    offers(w, w.pandit.id, w.pandit.userId, 10, 10);
    for (const o of w.ops.offers) o.offeredAt = ago(8);
    expect((await w.anomalies.run()).onlineRejecting.found).toBe(0);
    for (const o of w.ops.offers) {
      o.offeredAt = ago(1);
      o.status = 'cancelled';
    }
    expect((await w.anomalies.run()).onlineRejecting.found).toBe(0);
  });

  const pair = (w: World, customerId: string, completed: number, completedDaysAgo = 80) => {
    for (let i = 0; i < completed; i++) {
      w.ops.bookings.push({
        customerId,
        panditId: w.pandit.id,
        panditUserId: w.pandit.userId,
        status: 'completed',
        createdAt: ago(completedDaysAgo + 1),
        completedAt: ago(completedDaysAgo - i),
      });
    }
  };

  it('flags repeat-then-drop when the pair went quiet while the customer booked another pandit', async () => {
    const w = world();
    const customer = randomUUID();
    pair(w, customer, 3);
    w.ops.bookings.push({ customerId: customer, panditId: randomUUID(), panditUserId: randomUUID(), status: 'confirmed', createdAt: ago(10), completedAt: null });
    const r = await w.anomalies.run();
    expect(r.repeatThenDrop).toEqual({ found: 1, created: 1 });
    expect((await w.anomalies.run()).repeatThenDrop.created).toBe(0);
    const [f] = await w.flagsRepo.list({ kind: 'anomaly', limit: 5 });
    expect(f!.evidence).toMatchObject({ rule: 'repeat_drop', customerId: customer, panditId: w.pandit.id, completed: 3 });
    expect(f!.severity).toBe('normal');
  });

  it('flags when the pandit stayed active with other customers', async () => {
    const w = world();
    pair(w, randomUUID(), 4);
    w.ops.bookings.push({ customerId: randomUUID(), panditId: w.pandit.id, panditUserId: w.pandit.userId, status: 'completed', createdAt: ago(20), completedAt: ago(10) });
    expect((await w.anomalies.run()).repeatThenDrop.created).toBe(1);
  });

  it.each([
    ['only 2 completed', (w: World, c: string) => pair(w, c, 2)],
    ['still booking together', (w: World, c: string) => {
      pair(w, c, 3);
      w.ops.bookings.push({ customerId: c, panditId: w.pandit.id, panditUserId: w.pandit.userId, status: 'confirmed', createdAt: ago(5), completedAt: null });
    }],
    ['neither side active elsewhere', (w: World, c: string) => pair(w, c, 3)],
    ['completions too recent (inside the quiet gap)', (w: World, c: string) => pair(w, c, 3, 20)],
  ])('does not flag repeat-then-drop: %s', async (_n, setup) => {
    const w = world();
    setup(w, randomUUID());
    expect((await w.anomalies.run()).repeatThenDrop.found).toBe(0);
  });
});

describe('trust rules', () => {
  it('starts as an active placeholder and each save is a new audited version', async () => {
    const w = world();
    const v1 = await w.rules.get();
    expect(v1).toMatchObject({ version: 1, isPlaceholder: true, penaltyStep1Paise: 200000, penaltyStep2Paise: 500000 });
    const body = rulesBody(v1);
    const v2 = await w.rules.save(w.proposer, { ...body, rejectMinOffers: 20 }, META);
    expect(v2).toMatchObject({ version: 2, isPlaceholder: false, rejectMinOffers: 20, createdBy: w.proposer.id });
    expect(w.ops.rules.filter((r) => r.isActive)).toHaveLength(1);
    expect(w.ops.audits.at(-1)).toMatchObject({ action: 'trust.rules.save', actorId: w.proposer.id });
  });

  it('new thresholds drive the anomaly job', async () => {
    const w = world();
    for (let i = 0; i < 10; i++) {
      w.ops.offers.push({ panditId: w.pandit.id, panditUserId: w.pandit.userId, online: true, status: 'rejected', offeredAt: ago(1) });
    }
    const v1 = await w.rules.get();
    const body = rulesBody(v1);
    await w.rules.save(w.proposer, { ...body, rejectMinOffers: 11 }, META);
    expect((await w.anomalies.run()).onlineRejecting.found).toBe(0);
  });
});

describe('mystery shops', () => {
  const create = (w: World, extra: object = {}) =>
    w.shops.create(w.proposer, { panditId: w.pandit.id, shopperUserId: w.approver.id, dueDate: '2026-12-10', checklist: 'Ask for UPI payment', ...extra }, META);

  it('creates, lists by due date with a cursor, and rejects unknown pandit, booking and shopper', async () => {
    const w = world();
    const a = await create(w, { dueDate: '2026-12-12' });
    const b = await create(w, { dueDate: '2026-12-10' });
    await create(w, { dueDate: '2026-12-11', bookingId: BOOKING });
    const first = await w.shops.list({ limit: 2 });
    expect(first.items.map((s) => s.dueDate)).toEqual(['2026-12-10', '2026-12-11']);
    expect(first.nextCursor).toBeTruthy();
    const second = await w.shops.list({ limit: 2, cursor: first.nextCursor! });
    expect(second.items.map((s) => s.id)).toEqual([a.id]);
    expect(b.status).toBe('assigned');
    expect(await codeOf(create(w, { panditId: randomUUID() }))).toBe('PANDIT_NOT_FOUND');
    expect(await codeOf(create(w, { bookingId: randomUUID() }))).toBe('BOOKING_NOT_FOUND');
    expect(await codeOf(create(w, { shopperUserId: randomUUID() }))).toBe('SHOPPER_NOT_FOUND');
  });

  it('a fail raises one high mystery_shop flag; pass and inconclusive raise none', async () => {
    const w = world();
    const s1 = await create(w);
    const done = await w.shops.record(w.approver, s1.id, { outcome: 'fail', notes: 'asked for cash' }, META);
    expect(done).toMatchObject({ status: 'done', outcome: 'fail' });
    const flag = await w.flagsRepo.find(done.flagId!);
    expect(flag).toMatchObject({ kind: 'mystery_shop', severity: 'high', subjectPanditId: w.pandit.id, dedupeKey: `mystery-shop:${s1.id}` });
    for (const outcome of ['pass', 'inconclusive'] as const) {
      const s = await create(w);
      expect((await w.shops.record(w.approver, s.id, { outcome }, META)).flagId).toBeNull();
    }
    expect(await w.flagsRepo.list({ kind: 'mystery_shop', limit: 10 })).toHaveLength(1);
  });

  it('only the assigned shopper (or an admin) records; a second record is 409; cancel works once', async () => {
    const w = world();
    const outsider = w.kit.staffUser(['trust.review']);
    const s = await create(w);
    expect(await codeOf(w.shops.record(outsider, s.id, { outcome: 'pass' }, META))).toBe('NOT_YOUR_SHOP');
    await w.shops.record(w.proposer, s.id, { outcome: 'pass' }, META); // admin may
    expect(await codeOf(w.shops.record(w.approver, s.id, { outcome: 'pass' }, META))).toBe('MYSTERY_SHOP_NOT_ASSIGNED');
    const c = await create(w);
    expect((await w.shops.cancel(w.proposer, c.id, META)).status).toBe('cancelled');
    expect(await codeOf(w.shops.cancel(w.proposer, c.id, META))).toBe('MYSTERY_SHOP_NOT_ASSIGNED');
    expect(await codeOf(w.shops.get(randomUUID()))).toBe('MYSTERY_SHOP_NOT_FOUND');
    expect(w.ops.audits.map((a) => a.action)).toContain('trust.mystery_shop.record');
  });
});

describe('penalties', () => {
  it('proposing needs a reviewed flag about a pandit, and only one live penalty per flag', async () => {
    const w = world();
    const open = (await w.flags.raise({ kind: 'anomaly', userId: w.pandit.userId, bookingId: null, severity: 'normal', evidence: {}, dedupeKey: 'o' })).flagId;
    expect(await codeOf(w.penalties.propose(w.proposer, open, { reason: 'x' }, META))).toBe('FLAG_NOT_REVIEWED');
    expect(await codeOf(w.penalties.propose(w.proposer, randomUUID(), { reason: 'x' }, META))).toBe('FLAG_NOT_FOUND');
    const stranger = (await w.flags.raise({ kind: 'anomaly', userId: randomUUID(), bookingId: null, severity: 'normal', evidence: {}, dedupeKey: 's' })).flagId;
    await w.flagsRepo.resolveAudited(stranger, { status: 'reviewed', note: null, reviewerId: w.proposer.id, at: NOW }, () => ({ action: 'x', targetType: 't', targetId: 'i', requestId: null, ip: null, before: null, after: null }));
    expect(await codeOf(w.penalties.propose(w.proposer, stranger, { reason: 'x' }, META))).toBe('FLAG_NOT_ABOUT_PANDIT');
    const f = await reviewedFlag(w);
    const p = await w.penalties.propose(w.proposer, f, { reason: 'Off-platform payment' }, META);
    expect(p).toMatchObject({ status: 'proposed', proposedStep: 1, step: null, kind: null, decidedBy: null });
    expect(await codeOf(w.penalties.propose(w.proposer, f, { reason: 'again' }, META))).toBe('PENALTY_EXISTS');
  });

  it('four-eyes: the proposer cannot decide their own proposal (403 SELF_APPROVAL), nothing changes', async () => {
    const w = world();
    const f = await reviewedFlag(w);
    const p = await w.penalties.propose(w.proposer, f, { reason: 'r' }, META);
    expect(await codeOf(w.penalties.decide(w.proposer, p.id, { decision: 'approve' }, META))).toBe('SELF_APPROVAL');
    expect((await w.penalties.get(p.id)).status).toBe('proposed');
    expect(w.deductions.calls).toHaveLength(0);
    expect((await w.kit.mem.pandits.findById(w.pandit.id))?.status).toBe('approved');
  });

  it('step 1 = warning + Rs 2,000 deduction, notification, applied; status untouched; reapproval is 409', async () => {
    const w = world();
    const p = await approve(w, await reviewedFlag(w));
    expect(p).toMatchObject({ status: 'approved', step: 1, kind: 'warning', deductionPaise: 200000, decidedBy: w.approver.id, rulesVersion: 1 });
    expect(p.appliedAt).not.toBeNull();
    expect(w.deductions.calls).toEqual([{ panditId: w.pandit.id, amountPaise: 200000, reason: 'penalty', refType: 'penalty', refId: p.id }]);
    expect(w.notified).toEqual([{ userId: w.pandit.userId, template: 'pandit_penalty', data: { penaltyId: p.id, kind: 'warning', deductionPaise: 200000 } }]);
    expect((await w.kit.mem.pandits.findById(w.pandit.id))?.status).toBe('approved');
    expect(await codeOf(w.penalties.decide(w.approver, p.id, { decision: 'approve' }, META))).toBe('PENALTY_NOT_PROPOSED');
    expect(w.ops.audits.map((a) => a.action)).toEqual(expect.arrayContaining(['trust.penalty.propose', 'trust.penalty.approve']));
  });

  it('climbs: warning, then suspension (state machine, role revoked) + Rs 5,000, then deactivation with no deduction', async () => {
    const w = world();
    await approve(w, await reviewedFlag(w));
    const second = await approve(w, await reviewedFlag(w));
    expect(second).toMatchObject({ step: 2, kind: 'suspension', deductionPaise: 500000 });
    expect((await w.kit.mem.pandits.findById(w.pandit.id))?.status).toBe('suspended');
    expect(await w.kit.identity.users.getRoles(w.pandit.userId)).not.toContain('pandit');
    const third = await approve(w, await reviewedFlag(w));
    expect(third).toMatchObject({ step: 3, kind: 'deactivation', deductionPaise: 0, appliedAt: expect.any(String) });
    expect((await w.kit.mem.pandits.findById(w.pandit.id))?.status).toBe('deactivated');
    expect(w.deductions.calls.map((c) => c.amountPaise)).toEqual([200000, 500000]);
    // a fourth stays at 3 and tolerates the pandit already being deactivated
    const fourth = await approve(w, await reviewedFlag(w));
    expect(fourth).toMatchObject({ step: 3, kind: 'deactivation' });
  });

  it('penalties older than the window do not count', async () => {
    const w = world();
    await approve(w, await reviewedFlag(w));
    w.now = new Date(NOW.getTime() + 181 * DAY);
    expect((await approve(w, await reviewedFlag(w))).step).toBe(1);
  });

  it('a rejected penalty changes nothing and frees the flag for another proposal', async () => {
    const w = world();
    const f = await reviewedFlag(w);
    const p = await w.penalties.propose(w.proposer, f, { reason: 'r' }, META);
    const rejected = await w.penalties.decide(w.approver, p.id, { decision: 'reject', note: 'insufficient' }, META);
    expect(rejected).toMatchObject({ status: 'rejected', step: null, decisionNote: 'insufficient' });
    expect(w.deductions.calls).toHaveLength(0);
    expect(w.notified).toHaveLength(0);
    expect((await w.penalties.propose(w.proposer, f, { reason: 'retry' }, META)).status).toBe('proposed');
  });

  it('without a deduction port the penalty is approved but unapplied, and the reconcile completes it idempotently', async () => {
    const w = world();
    const clock = () => w.now;
    const bare = new PenaltyService(w.ops, w.flagsRepo, w.kit.mem.pandits, w.kit.verification, undefined, undefined, clock);
    const f = await reviewedFlag(w);
    const proposed = await bare.propose(w.proposer, f, { reason: 'r' }, META);
    const approved = await bare.decide(w.approver, proposed.id, { decision: 'approve' }, META);
    expect(approved).toMatchObject({ status: 'approved', appliedAt: null });
    expect(await bare.reconcile()).toBe(0);
    expect(await w.penalties.reconcile()).toBe(1); // this one has the port
    expect(await w.penalties.reconcile()).toBe(0);
    expect(w.deductions.calls).toHaveLength(1);
    expect((await w.penalties.get(proposed.id)).appliedAt).not.toBeNull();
  });

  it('a failing deduction leaves the penalty unapplied for the reconcile; status effects are not repeated', async () => {
    const w = world();
    const failing = { createDeduction: vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue({ applied: true }) };
    const svc = new PenaltyService(w.ops, w.flagsRepo, w.kit.mem.pandits, w.kit.verification, failing, undefined, () => w.now);
    await approve(w, await reviewedFlag(w)); // step 1 via the working service, so the next is a suspension
    const f = await reviewedFlag(w);
    const proposed = await svc.propose(w.proposer, f, { reason: 'r' }, META);
    const res = await svc.decide(w.approver, proposed.id, { decision: 'approve' }, META);
    expect(res).toMatchObject({ kind: 'suspension', appliedAt: null });
    expect((await w.kit.mem.pandits.findById(w.pandit.id))?.status).toBe('suspended');
    expect(await svc.reconcile()).toBe(1);
    expect(failing.createDeduction).toHaveBeenCalledTimes(2);
  });

  it('the pandit sees their approved penalties with the reason, not who decided; others see 404', async () => {
    const w = world();
    const p = await approve(w, await reviewedFlag(w));
    const page = await w.penalties.forPandit(w.pandit.userId, { limit: 20 });
    expect(page.items).toEqual([{ id: p.id, kind: 'warning', step: 1, reason: 'Took payment off-platform', deductionPaise: 200000, decidedAt: p.decidedAt }]);
    expect(JSON.stringify(page)).not.toContain(w.approver.id);
    expect(JSON.stringify(page)).not.toContain(w.proposer.id);
    expect(await codeOf(w.penalties.forPandit(randomUUID(), { limit: 20 }))).toBe('PANDIT_NOT_FOUND');
  });

  it('admin list filters by status and pandit and paginates', async () => {
    const w = world();
    for (let i = 0; i < 3; i++) await w.penalties.propose(w.proposer, await reviewedFlag(w), { reason: `r${i}` }, META);
    const first = await w.penalties.list({ status: 'proposed', limit: 2 });
    expect(first.items).toHaveLength(2);
    const second = await w.penalties.list({ status: 'proposed', limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(1);
    expect(await w.penalties.list({ pandit: randomUUID(), limit: 5 })).toMatchObject({ items: [] });
  });
});

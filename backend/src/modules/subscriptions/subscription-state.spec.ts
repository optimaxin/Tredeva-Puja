import type { SubscriptionStatus } from '../../db/schema/subscriptions.js';
import type { ProviderSubscription } from './provider/subscription-provider.js';
import type { SubscriptionRecord } from './repositories/subscriptions.repository.js';
import { evaluateEntitlement, reduceSnapshot } from './subscription-state.js';

const NOW = new Date('2026-12-01T00:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

const sub = (over: Partial<SubscriptionRecord> = {}): SubscriptionRecord => ({
  id: 'sub-1',
  userId: 'user-1',
  planId: 'plan-1',
  provider: 'fake',
  providerSubscriptionId: 'sub_x',
  status: 'created',
  totalCount: 120,
  paidCount: 0,
  remainingCount: 120,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  chargeAt: null,
  startedAt: null,
  endedAt: null,
  expireBy: null,
  cancelAtCycleEnd: false,
  cancelRequestedAt: null,
  cancelledBy: null,
  lastEventAt: null,
  lastSyncedAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const snap = (over: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
  subscriptionId: 'sub_x',
  planId: 'plan_x',
  status: 'active',
  rawStatus: 'active',
  currentStart: NOW,
  currentEnd: at(30),
  chargeAt: at(30),
  startAt: NOW,
  endAt: null,
  endedAt: null,
  expireBy: null,
  totalCount: 120,
  paidCount: 1,
  remainingCount: 119,
  hasScheduledChanges: false,
  ...over,
});

describe('evaluateEntitlement (decision 11 matrix)', () => {
  const ent = (
    status: SubscriptionStatus,
    periodEndDays: number | null,
    grantDays: number | null = null,
    revoked = false,
  ) =>
    evaluateEntitlement(
      [{ id: 's', status, currentPeriodEnd: periodEndDays === null ? null : at(periodEndDays) }],
      grantDays === null ? [] : [{ grantedUntil: at(grantDays), revokedAt: revoked ? NOW : null }],
      NOW,
    );

  it.each<[SubscriptionStatus, number | null, boolean]>([
    ['active', 10, true],
    ['active', null, true],
    ['active', -1, true], // renewal lag: the gateway still says active
    ['cancelled', 10, true], // paid period honoured
    ['cancelled', -1, false],
    ['cancelled', null, false],
    ['halted', 10, true],
    ['halted', -1, false],
    ['pending', 10, true],
    ['pending', -1, false],
    ['paused', 10, true],
    ['completed', 10, true],
    ['completed', -1, false],
    ['created', null, false],
    ['created', 10, false],
    ['authenticated', null, false],
    ['expired', 10, false],
  ])('%s with period end %s days away -> premium %s', (status, end, premium) => {
    const r = ent(status, end);
    expect(r.premium).toBe(premium);
    expect(r.source).toBe(premium ? 'subscription' : null);
  });

  it('a grant gives premium until it expires, and never once revoked', () => {
    expect(ent('cancelled', -5, 3)).toMatchObject({ premium: true, source: 'grant' });
    expect(ent('cancelled', -5, -1).premium).toBe(false);
    expect(ent('cancelled', -5, 3, true).premium).toBe(false);
  });

  it('a subscription wins over a grant; no rows -> not premium', () => {
    expect(ent('active', 10, 3).source).toBe('subscription');
    expect(evaluateEntitlement([], [], NOW)).toMatchObject({ premium: false, source: null });
  });

  it('boundary: a period ending exactly now is over', () => {
    expect(ent('cancelled', 0).premium).toBe(false);
  });

  it('reports the latest end when several subscriptions qualify', () => {
    const r = evaluateEntitlement(
      [
        { id: 'a', status: 'cancelled', currentPeriodEnd: at(5) },
        { id: 'b', status: 'cancelled', currentPeriodEnd: at(20) },
      ],
      [],
      NOW,
    );
    expect(r.subscriptionId).toBe('b');
    expect(r.until).toEqual(at(20));
  });
});

describe('reduceSnapshot (order-tolerant state machine)', () => {
  const ctx = (eventDays: number) => ({ eventAt: at(eventDays), now: at(eventDays) });

  it('activates a created subscription and extends the paid period', () => {
    const r = reduceSnapshot(sub(), snap(), ctx(0));
    expect(r.patch).toMatchObject({
      status: 'active',
      paidCount: 1,
      currentPeriodEnd: at(30),
      lastEventAt: at(0),
    });
    expect(r.statusChanged).toBe(true);
    expect(r.stale).toBe(false);
  });

  it('charged BEFORE activated: the later (older-timestamp) activated changes neither status nor period', () => {
    let cur = sub();
    const charged = reduceSnapshot(cur, snap({ paidCount: 1 }), ctx(1));
    cur = { ...cur, ...charged.patch };
    // `activated` carries an older snapshot (status active, but an earlier time and a shorter period).
    const late = reduceSnapshot(
      cur,
      snap({
        status: 'authenticated',
        rawStatus: 'authenticated',
        currentEnd: at(10),
        paidCount: 0,
      }),
      ctx(0),
    );
    expect(late.stale).toBe(true);
    expect(late.patch.status).toBeUndefined();
    expect(late.patch.currentPeriodEnd).toBeUndefined();
    expect(late.patch.paidCount).toBeUndefined();
  });

  it('the same event twice changes nothing but the sync stamp', () => {
    const first = reduceSnapshot(sub(), snap(), ctx(0));
    const cur = { ...sub(), ...first.patch };
    const again = reduceSnapshot(cur, snap(), ctx(0));
    expect(again.statusChanged).toBe(false);
    expect(Object.keys(again.patch)).toEqual(['lastSyncedAt']);
  });

  it('same timestamp: never moves backwards in the lifecycle', () => {
    const cur = sub({
      status: 'active',
      lastEventAt: at(0),
      currentPeriodEnd: at(30),
      paidCount: 1,
    });
    const r = reduceSnapshot(
      cur,
      snap({ status: 'authenticated', rawStatus: 'authenticated' }),
      ctx(0),
    );
    expect(r.patch.status).toBeUndefined();
    expect(r.stale).toBe(true);
  });

  it('a terminal subscription is never revived, but a late charge can still extend the paid period', () => {
    const cur = sub({
      status: 'cancelled',
      endedAt: at(1),
      lastEventAt: at(1),
      currentPeriodEnd: at(5),
      paidCount: 1,
    });
    const r = reduceSnapshot(cur, snap({ currentEnd: at(35), paidCount: 2 }), ctx(2));
    expect(r.patch.status).toBeUndefined();
    expect(r.patch.currentPeriodEnd).toEqual(at(35));
    expect(r.patch.paidCount).toBe(2);
    expect(r.stale).toBe(true);
  });

  it('records when it ended, and a pending change as a cycle-end cancel', () => {
    const cancelledNow = reduceSnapshot(
      sub({ status: 'active', lastEventAt: at(0) }),
      snap({ status: 'cancelled', rawStatus: 'cancelled', endedAt: at(2) }),
      ctx(2),
    );
    expect(cancelledNow.patch).toMatchObject({ status: 'cancelled', endedAt: at(2) });

    const scheduled = reduceSnapshot(
      sub({ status: 'active', lastEventAt: at(0) }),
      snap({ hasScheduledChanges: true }),
      ctx(1),
    );
    expect(scheduled.patch.cancelAtCycleEnd).toBe(true);
    expect(scheduled.patch.cancelRequestedAt).toBeDefined();
  });

  it('an unknown status from the gateway leaves the stored status alone', () => {
    const r = reduceSnapshot(
      sub({ status: 'active' }),
      snap({ status: null, rawStatus: 'something_new' }),
      ctx(1),
    );
    expect(r.patch.status).toBeUndefined();
  });

  it('halted then a later active (card updated) comes back to active', () => {
    const cur = sub({
      status: 'halted',
      lastEventAt: at(1),
      currentPeriodEnd: at(30),
      paidCount: 1,
    });
    const r = reduceSnapshot(cur, snap({ currentEnd: at(60), paidCount: 2 }), ctx(3));
    expect(r.patch).toMatchObject({ status: 'active', currentPeriodEnd: at(60), paidCount: 2 });
  });
});

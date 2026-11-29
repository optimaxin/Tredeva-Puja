import type { SubscriptionStatus } from '../../db/schema/subscriptions.js';
import { isTerminal } from './constants.js';
import type { ProviderSubscription } from './provider/subscription-provider.js';
import type {
  GrantRecord,
  SubscriptionPatch,
  SubscriptionRecord,
} from './repositories/subscriptions.repository.js';

/**
 * Pure rules of the subscription state machine (no I/O), so they are unit-tested to death and shared by the webhook,
 * the browser "verify" hint, the cancel call, the admin refresh and the hourly reconcile.
 *
 * Webhooks are redelivered and arrive OUT OF ORDER (Razorpay documents both), so a snapshot is applied like this:
 *   - the counters (`paid_count`) and the paid period (`current_period_end`) only ever move FORWARD;
 *   - the STATUS follows the snapshot only when the snapshot is newer than what we hold (provider event time; for equal
 *     times the "later" status in the normal lifecycle wins), and never leaves a terminal state;
 *   - an older snapshot still refreshes `last_synced_at` and can still extend the paid period.
 * So `charged` before `activated`, `activated` twice, or a stale `authenticated` after `active` all end in the same row.
 */

/** Where a status sits in the normal lifecycle: breaks ties between events with the same provider timestamp. */
const RANK: Record<SubscriptionStatus, number> = {
  created: 0,
  authenticated: 1,
  active: 2,
  pending: 3,
  halted: 3,
  paused: 3,
  cancelled: 4,
  completed: 4,
  expired: 4,
};

export type SnapshotSource = 'webhook' | 'fetch' | 'cancel' | 'verify' | 'reconcile' | 'admin';

export interface SnapshotContext {
  /** Provider time of the event (webhook `created_at`); for a fetch / cancel response, "now". */
  eventAt: Date;
  now: Date;
}

export interface ReducedSnapshot {
  patch: SubscriptionPatch;
  /** The status moved. */
  statusChanged: boolean;
  /** The snapshot was older than what we hold, or the row is terminal: its status was ignored. */
  stale: boolean;
}

const later = (a: Date | null, b: Date | null): Date | null => {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
};

export function reduceSnapshot(
  cur: SubscriptionRecord,
  snap: ProviderSubscription,
  ctx: SnapshotContext,
): ReducedSnapshot {
  const patch: SubscriptionPatch = { lastSyncedAt: ctx.now };
  const curTerminal = isTerminal(cur.status);

  // Newer = strictly later provider time, or the same time and a status further along (never backwards on a tie).
  const newer =
    !cur.lastEventAt ||
    ctx.eventAt.getTime() > cur.lastEventAt.getTime() ||
    (ctx.eventAt.getTime() === cur.lastEventAt.getTime() &&
      snap.status !== null &&
      RANK[snap.status] >= RANK[cur.status]);

  let status = cur.status;
  let statusChanged = false;
  if (snap.status !== null && newer && !curTerminal && snap.status !== cur.status) {
    status = snap.status;
    statusChanged = true;
    patch.status = status;
  }
  const stale = (snap.status !== null && !newer) || (curTerminal && snap.status !== cur.status);

  // Counters: forward only.
  const paid = Math.max(cur.paidCount, snap.paidCount ?? 0);
  if (paid !== cur.paidCount) patch.paidCount = paid;
  if (snap.paidCount !== null && snap.paidCount >= cur.paidCount && snap.remainingCount !== null) {
    if (snap.remainingCount !== cur.remainingCount) patch.remainingCount = snap.remainingCount;
  }

  // The paid period only ever moves forward (a late `activated` must not shrink what `charged` already extended).
  const end = later(cur.currentPeriodEnd, snap.currentEnd);
  if (snap.currentEnd && end === snap.currentEnd && !sameInstant(end, cur.currentPeriodEnd)) {
    patch.currentPeriodEnd = snap.currentEnd;
    if (snap.currentStart) patch.currentPeriodStart = snap.currentStart;
    if (snap.chargeAt) patch.chargeAt = snap.chargeAt;
  } else if (snap.chargeAt && newer && !curTerminal && !sameInstant(snap.chargeAt, cur.chargeAt)) {
    patch.chargeAt = snap.chargeAt;
  }
  const started = cur.startedAt ?? snap.startAt ?? snap.currentStart;
  if (started && !sameInstant(started, cur.startedAt)) patch.startedAt = started;

  // Ended: when the subscription became terminal (or the gateway says when it ended).
  if (!cur.endedAt && isTerminal(statusChanged ? status : cur.status) && snap.endedAt) {
    patch.endedAt = snap.endedAt;
  } else if (!cur.endedAt && statusChanged && isTerminal(status)) {
    patch.endedAt = ctx.now;
  }

  // We never change a subscription at the gateway except to cancel it, so a pending change IS a cycle-end cancel.
  if (snap.hasScheduledChanges && !cur.cancelAtCycleEnd && !isTerminal(status)) {
    patch.cancelAtCycleEnd = true;
    if (!cur.cancelRequestedAt) patch.cancelRequestedAt = ctx.now;
  }

  const eventAt = later(cur.lastEventAt, ctx.eventAt);
  if (eventAt && !sameInstant(eventAt, cur.lastEventAt)) patch.lastEventAt = eventAt;

  return { patch, statusChanged, stale };
}

const sameInstant = (a: Date | null, b: Date | null): boolean =>
  a === b || (a !== null && b !== null && a.getTime() === b.getTime());

// ------------------------------------------------------------------------------------------------ entitlement

export type EntitlementSource = 'subscription' | 'grant';

export interface Entitlement {
  premium: boolean;
  source: EntitlementSource | null;
  /** When the entitlement ends (subscription: the paid period; grant: `granted_until`). Null while an `active` subscription has no known end. */
  until: Date | null;
  /** The subscription that gives (or last gave) the entitlement. */
  subscriptionId: string | null;
}

/**
 * Decision 11, as one pure function. A user has premium when:
 *   - a subscription is `active`; OR
 *   - a subscription is anything else but has a paid period still running (`current_period_end > now`): cancelled and
 *     halted (the contract), and pending (a renewal charge is being retried), paused, completed (the last paid cycle);
 *   - an admin grant is not revoked and `granted_until > now`.
 * `created` and `authenticated` never have a paid period, so they never qualify; `expired` never started.
 * A subscription wins over a grant when both apply (`source`), the later end is reported.
 */
export function evaluateEntitlement(
  subscriptions: readonly Pick<SubscriptionRecord, 'id' | 'status' | 'currentPeriodEnd'>[],
  grants: readonly Pick<GrantRecord, 'grantedUntil' | 'revokedAt'>[],
  now: Date,
): Entitlement {
  let sub: { id: string; until: Date | null } | null = null;
  for (const s of subscriptions) {
    const paidPeriod = s.currentPeriodEnd !== null && s.currentPeriodEnd.getTime() > now.getTime();
    const qualifies =
      s.status === 'active' || (paidPeriod && s.status !== 'created' && s.status !== 'expired');
    if (!qualifies) continue;
    const until = s.currentPeriodEnd;
    if (!sub || (until && (!sub.until || until.getTime() > sub.until.getTime()))) {
      sub = { id: s.id, until };
    }
  }
  if (sub)
    return { premium: true, source: 'subscription', until: sub.until, subscriptionId: sub.id };
  let grant: Date | null = null;
  for (const g of grants) {
    if (g.revokedAt || g.grantedUntil.getTime() <= now.getTime()) continue;
    if (!grant || g.grantedUntil.getTime() > grant.getTime()) grant = g.grantedUntil;
  }
  if (grant) return { premium: true, source: 'grant', until: grant, subscriptionId: null };
  return { premium: false, source: null, until: null, subscriptionId: null };
}

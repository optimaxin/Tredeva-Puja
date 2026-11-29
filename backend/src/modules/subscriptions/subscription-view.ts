import type { SubscriptionPeriod, SubscriptionStatus } from '../../db/schema/subscriptions.js';
import { PREMIUM_PERKS } from './constants.js';
import type {
  ChargeRecord,
  GrantRecord,
  PlanRecord,
  SubscriptionRecord,
} from './repositories/subscriptions.repository.js';

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export interface PublicPlanView {
  code: string;
  period: SubscriptionPeriod;
  amountPaise: number;
  currency: 'INR';
  /** Stable i18n keys (the frontend ships en + hi strings for them). */
  perks: string[];
}

/** Only plans that exist at the gateway are sold. */
export const toPublicPlan = (p: PlanRecord): PublicPlanView => ({
  code: p.code,
  period: p.period,
  amountPaise: p.amountPaise,
  currency: p.currency,
  perks: [...PREMIUM_PERKS],
});

export interface SubscriptionView {
  id: string;
  planCode: string;
  period: SubscriptionPeriod;
  amountPaise: number;
  currency: 'INR';
  status: SubscriptionStatus;
  /** A cancel at the end of the paid cycle was requested: the status stays `active` until then. */
  cancelAtCycleEnd: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  /** The next charge, while billing continues. */
  nextChargeAt: string | null;
  paidCount: number;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

/** What the owner sees: no provider ids, no webhook internals. */
export const toSubscriptionView = (s: SubscriptionRecord, plan: PlanRecord): SubscriptionView => ({
  id: s.id,
  planCode: plan.code,
  period: plan.period,
  amountPaise: plan.amountPaise,
  currency: plan.currency,
  status: s.status,
  cancelAtCycleEnd: s.cancelAtCycleEnd,
  currentPeriodStart: iso(s.currentPeriodStart),
  currentPeriodEnd: iso(s.currentPeriodEnd),
  nextChargeAt: s.status === 'active' && !s.cancelAtCycleEnd ? iso(s.chargeAt) : null,
  paidCount: s.paidCount,
  startedAt: iso(s.startedAt),
  endedAt: iso(s.endedAt),
  createdAt: s.createdAt.toISOString(),
});

export interface ChargeView {
  id: string;
  subscriptionId: string;
  amountPaise: number;
  currency: 'INR';
  status: ChargeRecord['status'];
  method: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string;
  /** Always "receipt": a payment receipt, not a tax invoice (decision 13). */
  documentKind: 'receipt';
}

export const toChargeView = (c: ChargeRecord): ChargeView => ({
  id: c.id,
  subscriptionId: c.subscriptionId,
  amountPaise: c.amountPaise,
  currency: c.currency,
  status: c.status,
  method: c.method,
  periodStart: iso(c.periodStart),
  periodEnd: iso(c.periodEnd),
  paidAt: c.paidAt.toISOString(),
  documentKind: 'receipt',
});

export interface AdminSubscriptionView extends SubscriptionView {
  userId: string;
  providerSubscriptionId: string;
  provider: SubscriptionRecord['provider'];
  totalCount: number;
  remainingCount: number | null;
  cancelRequestedAt: string | null;
  cancelledBy: string | null;
  lastEventAt: string | null;
  lastSyncedAt: string;
}

export const toAdminSubscription = (
  s: SubscriptionRecord,
  plan: PlanRecord,
): AdminSubscriptionView => ({
  ...toSubscriptionView(s, plan),
  userId: s.userId,
  providerSubscriptionId: s.providerSubscriptionId,
  provider: s.provider,
  totalCount: s.totalCount,
  remainingCount: s.remainingCount,
  cancelRequestedAt: iso(s.cancelRequestedAt),
  cancelledBy: s.cancelledBy,
  lastEventAt: iso(s.lastEventAt),
  lastSyncedAt: s.lastSyncedAt.toISOString(),
});

export interface AdminPlanView {
  id: string;
  code: string;
  name: string;
  period: SubscriptionPeriod;
  amountPaise: number;
  currency: 'INR';
  totalCount: number;
  razorpayPlanId: string | null;
  syncedAt: string | null;
  isActive: boolean;
}

export const toAdminPlan = (p: PlanRecord): AdminPlanView => ({
  id: p.id,
  code: p.code,
  name: p.name,
  period: p.period,
  amountPaise: p.amountPaise,
  currency: p.currency,
  totalCount: p.totalCount,
  razorpayPlanId: p.razorpayPlanId,
  syncedAt: iso(p.syncedAt),
  isActive: p.isActive,
});

export interface GrantView {
  id: string;
  userId: string;
  grantedUntil: string;
  reason: string;
  grantedBy: string;
  revokedAt: string | null;
  revokedBy: string | null;
  createdAt: string;
}

export const toGrantView = (g: GrantRecord): GrantView => ({
  id: g.id,
  userId: g.userId,
  grantedUntil: g.grantedUntil.toISOString(),
  reason: g.reason,
  grantedBy: g.grantedBy,
  revokedAt: iso(g.revokedAt),
  revokedBy: g.revokedBy,
  createdAt: g.createdAt.toISOString(),
});

/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import {
  OPEN_SUBSCRIPTION_STATUSES,
  type SubscriptionStatus,
} from '../../../db/schema/subscriptions.js';
import type {
  AdminListQuery,
  AuditBuilder,
  ChargeListQuery,
  ChargeRecord,
  GrantRecord,
  NewCharge,
  NewGrant,
  NewSubscription,
  OutboxDraft,
  PlanRecord,
  SubscriptionPatch,
  SubscriptionRecord,
  SubscriptionsRepository,
  TxAudit,
  WebhookEventRow,
} from '../repositories/subscriptions.repository.js';

/** Where outbox rows go: the bookings in-memory repository in the kit (one shared `outbox`, like production). */
export interface OutboxSink {
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

const OPEN = new Set<SubscriptionStatus>(OPEN_SUBSCRIPTION_STATUSES);
const newestFirst =
  <T extends { id: string }>(at: (r: T) => Date) =>
  (a: T, b: T) =>
    at(b).getTime() - at(a).getTime() || b.id.localeCompare(a.id);
const beforeCursor = (at: Date, id: string, after?: { at: string; id: string }) =>
  !after || at.toISOString() < after.at || (at.toISOString() === after.at && id < after.id);

/** In-memory subscriptions for unit and e2e tests (the Drizzle repository mirrors it). */
export class InMemorySubscriptionsRepository implements SubscriptionsRepository {
  readonly plans = new Map<string, PlanRecord>();
  readonly subscriptions = new Map<string, SubscriptionRecord>();
  readonly charges = new Map<string, ChargeRecord>();
  readonly grants = new Map<string, GrantRecord>();
  readonly webhookEvents = new Map<string, WebhookEventRow>();
  readonly audits: ({ actorId: string | null } & TxAudit)[] = [];
  now: () => Date = () => new Date();

  constructor(private readonly outbox: OutboxSink) {
    // The two launch plans, exactly as 0018 seeds them.
    this.seedPlan({
      code: 'premium_monthly',
      period: 'monthly',
      amountPaise: 9900,
      totalCount: 120,
    });
    this.seedPlan({
      code: 'premium_yearly',
      period: 'yearly',
      amountPaise: 79_900,
      totalCount: 10,
    });
  }

  seedPlan(
    p: Pick<PlanRecord, 'code' | 'period' | 'amountPaise' | 'totalCount'> & Partial<PlanRecord>,
  ) {
    const now = this.now();
    const row: PlanRecord = {
      id: randomUUID(),
      name: `Tredeva Premium (${p.period})`,
      currency: 'INR',
      razorpayPlanId: null,
      syncedAt: null,
      isActive: true,
      sort: this.plans.size + 1,
      createdAt: now,
      updatedAt: now,
      ...p,
    };
    this.plans.set(row.id, row);
    return row;
  }

  private audit(actorId: string | null, a: TxAudit) {
    this.audits.push({ actorId, ...structuredClone(a) });
  }

  enqueueOutbox(drafts: OutboxDraft[]) {
    return this.outbox.enqueueOutbox(drafts);
  }

  // ------------------------------------------------------------------ plans
  async listPlans(opts: { activeOnly?: boolean } = {}) {
    return [...this.plans.values()]
      .filter((p) => !opts.activeOnly || p.isActive)
      .sort((a, b) => a.sort - b.sort)
      .map((p) => structuredClone(p));
  }
  async findPlanByCode(code: string) {
    const p = [...this.plans.values()].find((x) => x.code === code);
    return p ? structuredClone(p) : null;
  }
  async findPlanById(id: string) {
    const p = this.plans.get(id);
    return p ? structuredClone(p) : null;
  }
  async markPlanSynced(
    id: string,
    razorpayPlanId: string,
    at: Date,
    actorId: string,
    audit: AuditBuilder<PlanRecord>,
  ) {
    const p = this.plans.get(id);
    if (!p) return null;
    if (p.razorpayPlanId) return 'already_synced' as const;
    const before = structuredClone(p);
    p.razorpayPlanId = razorpayPlanId;
    p.syncedAt = at;
    p.updatedAt = this.now();
    this.audit(actorId, audit(before, structuredClone(p)));
    return structuredClone(p);
  }

  // ------------------------------------------------------------------ subscriptions
  async createSubscription(input: NewSubscription) {
    const subs = [...this.subscriptions.values()];
    if (
      OPEN.has(input.status) &&
      subs.some((s) => s.userId === input.userId && OPEN.has(s.status))
    ) {
      return 'open_exists' as const;
    }
    if (subs.some((s) => s.providerSubscriptionId === input.providerSubscriptionId)) {
      throw new Error('duplicate provider subscription id');
    }
    const now = this.now();
    const row: SubscriptionRecord = {
      id: randomUUID(),
      ...input,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      chargeAt: null,
      startedAt: null,
      endedAt: null,
      cancelAtCycleEnd: false,
      cancelRequestedAt: null,
      cancelledBy: null,
      lastEventAt: null,
      lastSyncedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.subscriptions.set(row.id, row);
    return structuredClone(row);
  }
  async findSubscription(id: string) {
    const s = this.subscriptions.get(id);
    return s ? structuredClone(s) : null;
  }
  async findOwnedSubscription(userId: string, id: string) {
    const s = this.subscriptions.get(id);
    return s && s.userId === userId ? structuredClone(s) : null;
  }
  async findByProviderId(providerSubscriptionId: string) {
    const s = [...this.subscriptions.values()].find(
      (x) => x.providerSubscriptionId === providerSubscriptionId,
    );
    return s ? structuredClone(s) : null;
  }
  async findOpenForUser(userId: string) {
    const s = [...this.subscriptions.values()].find(
      (x) => x.userId === userId && OPEN.has(x.status),
    );
    return s ? structuredClone(s) : null;
  }
  async listForUser(userId: string, limit: number) {
    return [...this.subscriptions.values()]
      .filter((s) => s.userId === userId)
      .sort(newestFirst((s) => s.createdAt))
      .slice(0, limit)
      .map((s) => structuredClone(s));
  }
  async listForAdmin(q: AdminListQuery) {
    return [...this.subscriptions.values()]
      .filter((s) => !q.status || s.status === q.status)
      .filter((s) => !q.userId || s.userId === q.userId)
      .filter((s) => !q.planCode || this.plans.get(s.planId)?.code === q.planCode)
      .sort(newestFirst((s) => s.createdAt))
      .filter((s) => beforeCursor(s.createdAt, s.id, q.after))
      .slice(0, q.limit)
      .map((s) => structuredClone(s));
  }
  async listStaleOpen(before: Date, limit: number) {
    return [...this.subscriptions.values()]
      .filter((s) => OPEN.has(s.status) && s.lastSyncedAt < before)
      .sort((a, b) => a.lastSyncedAt.getTime() - b.lastSyncedAt.getTime())
      .slice(0, limit)
      .map((s) => structuredClone(s));
  }
  async mutate(
    id: string,
    decide: (current: SubscriptionRecord) => SubscriptionPatch | null,
    audit?: { actorId: string; build: AuditBuilder<SubscriptionRecord> },
  ) {
    const cur = this.subscriptions.get(id);
    if (!cur) return null;
    const before = structuredClone(cur);
    const patch = decide(structuredClone(cur));
    if (patch) {
      Object.assign(cur, patch);
      cur.updatedAt = this.now();
    }
    const after = structuredClone(cur);
    if (audit) this.audit(audit.actorId, audit.build(before, after));
    return { before, after };
  }

  // ------------------------------------------------------------------ charges
  async insertCharge(input: NewCharge, outbox: (chargeId: string) => OutboxDraft[]) {
    const existing = [...this.charges.values()].find(
      (c) => c.providerPaymentId === input.providerPaymentId,
    );
    if (existing) return { charge: structuredClone(existing), inserted: false };
    const row: ChargeRecord = {
      id: randomUUID(),
      ...input,
      receiptEmailedAt: null,
      createdAt: this.now(),
    };
    this.charges.set(row.id, row);
    await this.outbox.enqueueOutbox(outbox(row.id));
    return { charge: structuredClone(row), inserted: true };
  }
  async findCharge(id: string) {
    const c = this.charges.get(id);
    return c ? structuredClone(c) : null;
  }
  async listChargesForUser(userId: string, q: ChargeListQuery) {
    return [...this.charges.values()]
      .filter((c) => c.userId === userId)
      .sort(newestFirst((c) => c.paidAt))
      .filter((c) => beforeCursor(c.paidAt, c.id, q.after))
      .slice(0, q.limit)
      .map((c) => structuredClone(c));
  }
  async listChargesForSubscription(subscriptionId: string, limit: number) {
    return [...this.charges.values()]
      .filter((c) => c.subscriptionId === subscriptionId)
      .sort(newestFirst((c) => c.paidAt))
      .slice(0, limit)
      .map((c) => structuredClone(c));
  }
  async markReceiptEmailed(id: string, at: Date) {
    const c = this.charges.get(id);
    if (c && !c.receiptEmailedAt) c.receiptEmailedAt = at;
  }
  async listChargesWithoutReceipt(from: Date, before: Date, limit: number) {
    return [...this.charges.values()]
      .filter(
        (c) =>
          c.status === 'captured' &&
          !c.receiptEmailedAt &&
          c.createdAt >= from &&
          c.createdAt < before,
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map((c) => structuredClone(c));
  }

  // ------------------------------------------------------------------ webhook dedupe
  async claimWebhookEvent(input: {
    eventId: string;
    eventType: string;
    providerSubscriptionId: string | null;
    eventCreatedAt: Date | null;
  }) {
    const existing = this.webhookEvents.get(input.eventId);
    if (existing) {
      if (existing.processedAt) return { claimed: false };
      existing.attempts += 1;
      return { claimed: true };
    }
    this.webhookEvents.set(input.eventId, {
      ...input,
      receivedAt: this.now(),
      processedAt: null,
      outcome: null,
      attempts: 1,
      lastError: null,
    });
    return { claimed: true };
  }
  async finishWebhookEvent(eventId: string, outcome: string, at: Date) {
    const e = this.webhookEvents.get(eventId);
    if (e) {
      e.processedAt = at;
      e.outcome = outcome;
      e.lastError = null;
    }
  }
  async failWebhookEvent(eventId: string, error: string) {
    const e = this.webhookEvents.get(eventId);
    if (e) e.lastError = error.slice(0, 300);
  }
  async findWebhookEvent(eventId: string) {
    const e = this.webhookEvents.get(eventId);
    return e ? { ...e } : null;
  }

  // ------------------------------------------------------------------ grants
  async createGrant(input: NewGrant, actorId: string, audit: AuditBuilder<GrantRecord>) {
    const row: GrantRecord = {
      id: randomUUID(),
      ...input,
      grantedBy: actorId,
      revokedAt: null,
      revokedBy: null,
      createdAt: this.now(),
    };
    this.grants.set(row.id, row);
    this.audit(actorId, audit(null, structuredClone(row)));
    return structuredClone(row);
  }
  async findGrant(id: string) {
    const g = this.grants.get(id);
    return g ? structuredClone(g) : null;
  }
  async revokeGrant(id: string, at: Date, actorId: string, audit: AuditBuilder<GrantRecord>) {
    const g = this.grants.get(id);
    if (!g) return null;
    if (g.revokedAt) return 'already_revoked' as const;
    const before = structuredClone(g);
    g.revokedAt = at;
    g.revokedBy = actorId;
    this.audit(actorId, audit(before, structuredClone(g)));
    return structuredClone(g);
  }
  async listActiveGrants(userId: string, now: Date) {
    return [...this.grants.values()]
      .filter((g) => g.userId === userId && !g.revokedAt && g.grantedUntil > now)
      .sort((a, b) => b.grantedUntil.getTime() - a.grantedUntil.getTime())
      .map((g) => structuredClone(g));
  }
  async listGrants(opts: { userId?: string; limit: number }) {
    return [...this.grants.values()]
      .filter((g) => !opts.userId || g.userId === opts.userId)
      .sort(newestFirst((g) => g.createdAt))
      .slice(0, opts.limit)
      .map((g) => structuredClone(g));
  }
}

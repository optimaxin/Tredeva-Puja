import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { outbox } from '../../../db/schema/bookings.js';
import {
  OPEN_SUBSCRIPTION_STATUSES,
  premiumGrants,
  subscriptionCharges,
  subscriptionPlans,
  subscriptions,
  subscriptionWebhookEvents,
  type PremiumGrantRow,
  type SubscriptionChargeRow,
  type SubscriptionPlanRow,
  type SubscriptionRow,
  type SubscriptionWebhookEventRow,
} from '../../../db/schema/subscriptions.js';
import { redactPii } from '../../admin/pii-mask.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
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

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const toPlan = (r: SubscriptionPlanRow): PlanRecord => ({ ...r });
const toSub = (r: SubscriptionRow): SubscriptionRecord => ({ ...r });
const toCharge = (r: SubscriptionChargeRow): ChargeRecord => ({ ...r });
const toGrant = (r: PremiumGrantRow): GrantRecord => ({ ...r });
const toEvent = (r: SubscriptionWebhookEventRow): WebhookEventRow => ({ ...r });

const OPEN = [...OPEN_SUBSCRIPTION_STATUSES];

@Injectable()
export class DrizzleSubscriptionsRepository implements SubscriptionsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Q, actorId: string, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  private async enqueueIn(q: Q, drafts: OutboxDraft[]): Promise<void> {
    if (drafts.length === 0) return;
    await q
      .insert(outbox)
      .values(
        drafts.map((d) => ({
          topic: d.topic,
          payload: d.payload,
          dedupeKey: d.dedupeKey ?? null,
          ...(d.availableAt ? { availableAt: d.availableAt } : {}),
        })),
      )
      .onConflictDoNothing();
  }

  enqueueOutbox(drafts: OutboxDraft[]) {
    return this.enqueueIn(this.db, drafts);
  }

  // ===================================================================== plans
  async listPlans(opts: { activeOnly?: boolean } = {}) {
    const rows = await this.db
      .select()
      .from(subscriptionPlans)
      .where(opts.activeOnly ? eq(subscriptionPlans.isActive, true) : undefined)
      .orderBy(asc(subscriptionPlans.sort), asc(subscriptionPlans.code));
    return rows.map(toPlan);
  }

  async findPlanByCode(code: string) {
    const [row] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, code));
    return row ? toPlan(row) : null;
  }

  async findPlanById(id: string) {
    const [row] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, id));
    return row ? toPlan(row) : null;
  }

  async markPlanSynced(
    id: string,
    razorpayPlanId: string,
    at: Date,
    actorId: string,
    audit: AuditBuilder<PlanRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.id, id))
        .for('update');
      if (!before) return null;
      if (before.razorpayPlanId) return 'already_synced' as const;
      const [after] = await tx
        .update(subscriptionPlans)
        .set({ razorpayPlanId, syncedAt: at })
        .where(and(eq(subscriptionPlans.id, id), isNull(subscriptionPlans.razorpayPlanId)))
        .returning();
      await this.insertAudit(tx, actorId, audit(toPlan(before), toPlan(after!)));
      return toPlan(after!);
    });
  }

  // ===================================================================== subscriptions
  async createSubscription(input: NewSubscription) {
    try {
      const [row] = await this.db.insert(subscriptions).values(input).returning();
      return toSub(row!);
    } catch (err) {
      // The partial unique index: one non-terminal subscription per user.
      if (uniqueViolationConstraint(err) === 'subscriptions_one_open_per_user_key') {
        return 'open_exists' as const;
      }
      throw err;
    }
  }

  async findSubscription(id: string) {
    const [row] = await this.db.select().from(subscriptions).where(eq(subscriptions.id, id));
    return row ? toSub(row) : null;
  }

  async findOwnedSubscription(userId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, userId)));
    return row ? toSub(row) : null;
  }

  async findByProviderId(providerSubscriptionId: string) {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.providerSubscriptionId, providerSubscriptionId));
    return row ? toSub(row) : null;
  }

  async findOpenForUser(userId: string) {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, OPEN)));
    return row ? toSub(row) : null;
  }

  async listForUser(userId: string, limit: number) {
    const rows = await this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
      .limit(limit);
    return rows.map(toSub);
  }

  async listForAdmin(q: AdminListQuery) {
    const conds: (SQL | undefined)[] = [
      q.status ? eq(subscriptions.status, q.status) : undefined,
      q.userId ? eq(subscriptions.userId, q.userId) : undefined,
      q.planCode
        ? sql`${subscriptions.planId} in (select id from subscription_plans where code = ${q.planCode})`
        : undefined,
      q.after
        ? or(
            lt(subscriptions.createdAt, new Date(q.after.at)),
            and(
              eq(subscriptions.createdAt, new Date(q.after.at)),
              lt(subscriptions.id, q.after.id),
            ),
          )
        : undefined,
    ];
    const rows = await this.db
      .select()
      .from(subscriptions)
      .where(and(...conds))
      .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
      .limit(q.limit);
    return rows.map(toSub);
  }

  async listStaleOpen(before: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(subscriptions)
      .where(and(inArray(subscriptions.status, OPEN), lt(subscriptions.lastSyncedAt, before)))
      .orderBy(asc(subscriptions.lastSyncedAt))
      .limit(limit);
    return rows.map(toSub);
  }

  async mutate(
    id: string,
    decide: (current: SubscriptionRecord) => SubscriptionPatch | null,
    audit?: { actorId: string; build: AuditBuilder<SubscriptionRecord> },
  ) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, id))
        .for('update');
      if (!row) return null;
      const before = toSub(row);
      const patch = decide(before);
      let after = before;
      if (patch && Object.keys(patch).length > 0) {
        const [updated] = await tx
          .update(subscriptions)
          .set(patch)
          .where(eq(subscriptions.id, id))
          .returning();
        after = toSub(updated!);
      }
      if (audit) await this.insertAudit(tx, audit.actorId, audit.build(before, after));
      return { before, after };
    });
  }

  // ===================================================================== charges
  async insertCharge(input: NewCharge, outboxFor: (chargeId: string) => OutboxDraft[]) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(subscriptionCharges)
        .values(input)
        .onConflictDoNothing({ target: subscriptionCharges.providerPaymentId })
        .returning();
      if (row) {
        await this.enqueueIn(tx, outboxFor(row.id));
        return { charge: toCharge(row), inserted: true };
      }
      const [existing] = await tx
        .select()
        .from(subscriptionCharges)
        .where(eq(subscriptionCharges.providerPaymentId, input.providerPaymentId));
      return { charge: toCharge(existing!), inserted: false };
    });
  }

  async findCharge(id: string) {
    const [row] = await this.db
      .select()
      .from(subscriptionCharges)
      .where(eq(subscriptionCharges.id, id));
    return row ? toCharge(row) : null;
  }

  async listChargesForUser(userId: string, q: ChargeListQuery) {
    const rows = await this.db
      .select()
      .from(subscriptionCharges)
      .where(
        and(
          eq(subscriptionCharges.userId, userId),
          q.after
            ? or(
                lt(subscriptionCharges.paidAt, new Date(q.after.at)),
                and(
                  eq(subscriptionCharges.paidAt, new Date(q.after.at)),
                  lt(subscriptionCharges.id, q.after.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(subscriptionCharges.paidAt), desc(subscriptionCharges.id))
      .limit(q.limit);
    return rows.map(toCharge);
  }

  async listChargesForSubscription(subscriptionId: string, limit: number) {
    const rows = await this.db
      .select()
      .from(subscriptionCharges)
      .where(eq(subscriptionCharges.subscriptionId, subscriptionId))
      .orderBy(desc(subscriptionCharges.paidAt), desc(subscriptionCharges.id))
      .limit(limit);
    return rows.map(toCharge);
  }

  async markReceiptEmailed(id: string, at: Date) {
    await this.db
      .update(subscriptionCharges)
      .set({ receiptEmailedAt: at })
      .where(and(eq(subscriptionCharges.id, id), isNull(subscriptionCharges.receiptEmailedAt)));
  }

  async listChargesWithoutReceipt(from: Date, before: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(subscriptionCharges)
      .where(
        and(
          eq(subscriptionCharges.status, 'captured'),
          isNull(subscriptionCharges.receiptEmailedAt),
          sql`${subscriptionCharges.createdAt} >= ${from}`,
          lt(subscriptionCharges.createdAt, before),
        ),
      )
      .orderBy(asc(subscriptionCharges.createdAt))
      .limit(limit);
    return rows.map(toCharge);
  }

  // ===================================================================== webhook dedupe
  async claimWebhookEvent(input: {
    eventId: string;
    eventType: string;
    providerSubscriptionId: string | null;
    eventCreatedAt: Date | null;
  }) {
    return this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(subscriptionWebhookEvents)
        .values({ ...input, attempts: 1 })
        .onConflictDoNothing({ target: subscriptionWebhookEvents.eventId })
        .returning();
      if (inserted) return { claimed: true };
      // Seen before: lock the row; processed = a redelivery (skip), unfinished = a retry after a failure (claim again).
      const [existing] = await tx
        .select()
        .from(subscriptionWebhookEvents)
        .where(eq(subscriptionWebhookEvents.eventId, input.eventId))
        .for('update');
      if (!existing || existing.processedAt) return { claimed: false };
      await tx
        .update(subscriptionWebhookEvents)
        .set({ attempts: sql`${subscriptionWebhookEvents.attempts} + 1` })
        .where(eq(subscriptionWebhookEvents.eventId, input.eventId));
      return { claimed: true };
    });
  }

  async finishWebhookEvent(eventId: string, outcome: string, at: Date) {
    await this.db
      .update(subscriptionWebhookEvents)
      .set({ processedAt: at, outcome: outcome.slice(0, 80), lastError: null })
      .where(eq(subscriptionWebhookEvents.eventId, eventId));
  }

  async failWebhookEvent(eventId: string, error: string) {
    await this.db
      .update(subscriptionWebhookEvents)
      .set({ lastError: error.slice(0, 300) })
      .where(eq(subscriptionWebhookEvents.eventId, eventId));
  }

  async findWebhookEvent(eventId: string) {
    const [row] = await this.db
      .select()
      .from(subscriptionWebhookEvents)
      .where(eq(subscriptionWebhookEvents.eventId, eventId));
    return row ? toEvent(row) : null;
  }

  // ===================================================================== grants
  async createGrant(input: NewGrant, actorId: string, audit: AuditBuilder<GrantRecord>) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(premiumGrants)
        .values({ ...input, grantedBy: actorId })
        .returning();
      const rec = toGrant(row!);
      await this.insertAudit(tx, actorId, audit(null, rec));
      return rec;
    });
  }

  async findGrant(id: string) {
    const [row] = await this.db.select().from(premiumGrants).where(eq(premiumGrants.id, id));
    return row ? toGrant(row) : null;
  }

  async revokeGrant(id: string, at: Date, actorId: string, audit: AuditBuilder<GrantRecord>) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(premiumGrants)
        .where(eq(premiumGrants.id, id))
        .for('update');
      if (!before) return null;
      if (before.revokedAt) return 'already_revoked' as const;
      const [after] = await tx
        .update(premiumGrants)
        .set({ revokedAt: at, revokedBy: actorId })
        .where(eq(premiumGrants.id, id))
        .returning();
      await this.insertAudit(tx, actorId, audit(toGrant(before), toGrant(after!)));
      return toGrant(after!);
    });
  }

  async listActiveGrants(userId: string, now: Date) {
    const rows = await this.db
      .select()
      .from(premiumGrants)
      .where(
        and(
          eq(premiumGrants.userId, userId),
          isNull(premiumGrants.revokedAt),
          gt(premiumGrants.grantedUntil, now),
        ),
      )
      .orderBy(desc(premiumGrants.grantedUntil));
    return rows.map(toGrant);
  }

  async listGrants(opts: { userId?: string; limit: number }) {
    const rows = await this.db
      .select()
      .from(premiumGrants)
      .where(opts.userId ? eq(premiumGrants.userId, opts.userId) : undefined)
      .orderBy(desc(premiumGrants.createdAt), desc(premiumGrants.id))
      .limit(opts.limit);
    return rows.map(toGrant);
  }
}

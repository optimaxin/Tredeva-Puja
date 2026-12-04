import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lt, or, sql } from 'drizzle-orm';
import { DbService, type Database } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { mysteryShops, penalties, trustRules } from '../../../db/schema/trust-v1.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { AuditBuilder, CrudResult } from '../../bookings/repositories/bookings.repository.js';
import type {
  MysteryShopCompletion,
  MysteryShopQuery,
  MysteryShopRecord,
  NewMysteryShop,
  NewPenalty,
  PenaltyDecision,
  PenaltyQuery,
  PenaltyRecord,
  RejectingPanditHit,
  RepeatDropHit,
  TrustOpsRepository,
  TrustRulesRecord,
  TrustRulesValues,
} from '../trust-ops.repository.js';

const DAY_MS = 86_400_000;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

@Injectable()
export class DrizzleTrustOpsRepository implements TrustOpsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  /** Writes the audit row inside the caller's transaction. */
  private async audit<T>(
    tx: Tx,
    actorUserId: string,
    build: AuditBuilder<T>,
    before: T | null,
    after: T | null,
  ) {
    const a = build(before, after);
    await tx.insert(adminAuditLog).values({
      actorUserId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  // ------------------------------------------------------------------ rules
  async activeRules(): Promise<TrustRulesRecord> {
    const [row] = await this.db.select().from(trustRules).where(eq(trustRules.isActive, true));
    if (!row) throw new Error('trust_rules has no active row (migration 0023 seeds one)');
    return row;
  }

  saveRules(values: TrustRulesValues, actorId: string, at: Date, audit: AuditBuilder<TrustRulesRecord>) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(trustRules).where(eq(trustRules.isActive, true)).for('update');
      await tx.update(trustRules).set({ isActive: false }).where(eq(trustRules.isActive, true));
      const [after] = await tx
        .insert(trustRules)
        .values({ ...values, isActive: true, isPlaceholder: false, createdBy: actorId, createdAt: at })
        .returning();
      await this.audit(tx, actorId, audit, before ?? null, after!);
      return after!;
    });
  }

  // ---------------------------------------------------------------- anomaly
  /**
   * EXPLAIN notes (UNVERIFIED on real data): range scan on dispatch_offers_offered_at_idx, then pandit_profiles by
   * primary key. Counting only, no free text is selected.
   */
  async findRejectingPandits(since: Date, rules: TrustRulesRecord): Promise<RejectingPanditHit[]> {
    const rows = await this.db.execute<{ panditId: string; userId: string; offers: number; bad: number }>(sql`
      select o.pandit_id as "panditId", p.user_id as "userId", count(*)::int as offers,
             (count(*) filter (where o.status in ('rejected', 'expired')))::int as bad
      from dispatch_offers o
      join pandit_profiles p on p.id = o.pandit_id
      where o.offered_at >= ${since.toISOString()}::timestamptz
        and o.status in ('accepted', 'rejected', 'expired')
        and p.is_online
      group by o.pandit_id, p.user_id
      having count(*) >= ${rules.rejectMinOffers}
         and (count(*) filter (where o.status in ('rejected', 'expired')))::bigint * 10000
             >= ${rules.rejectRatioBps}::bigint * count(*)
      order by o.pandit_id`);
    return rows.map((r) => ({ panditId: r.panditId, userId: r.userId, offers: r.offers, rejectedOrExpired: r.bad }));
  }

  /**
   * EXPLAIN notes (UNVERIFIED on real data): the `pairs` CTE is a range scan on bookings_completed_pair_idx; the NOT EXISTS
   * probes bookings_customer_idx (customer_id, created_at); the "pandit still active" probe uses bookings_pandit_completed_idx.
   */
  async findRepeatThenDrop(now: Date, rules: TrustRulesRecord): Promise<RepeatDropHit[]> {
    const quietSince = new Date(now.getTime() - rules.repeatGapDays * DAY_MS);
    const windowStart = new Date(quietSince.getTime() - rules.repeatWindowDays * DAY_MS);
    const rows = await this.db.execute<{
      customerId: string;
      panditId: string;
      panditUserId: string;
      completed: number;
      last: Date | string;
    }>(sql`
      with pairs as (
        select b.customer_id, b.pandit_id, count(*)::int as completed, max(b.completed_at) as last
        from bookings b
        where b.completed_at is not null and b.pandit_id is not null
          and b.completed_at >= ${windowStart.toISOString()}::timestamptz
          and b.completed_at < ${quietSince.toISOString()}::timestamptz
        group by b.customer_id, b.pandit_id
        having count(*) >= ${rules.repeatMinCompleted}
      )
      select pr.customer_id as "customerId", pr.pandit_id as "panditId", p.user_id as "panditUserId",
             pr.completed, pr.last
      from pairs pr
      join pandit_profiles p on p.id = pr.pandit_id
      where not exists (
              select 1 from bookings x
              where x.customer_id = pr.customer_id and x.pandit_id = pr.pandit_id
                and x.created_at >= ${quietSince.toISOString()}::timestamptz
                and x.status not in ('created', 'failed'))
        and (exists (
              select 1 from bookings o
              where o.customer_id = pr.customer_id and o.pandit_id is not null and o.pandit_id <> pr.pandit_id
                and o.created_at >= ${quietSince.toISOString()}::timestamptz and o.status not in ('created', 'failed'))
          or exists (
              select 1 from bookings q
              where q.pandit_id = pr.pandit_id and q.completed_at >= ${quietSince.toISOString()}::timestamptz
                and q.customer_id <> pr.customer_id))
      order by pr.customer_id, pr.pandit_id`);
    return rows.map((r) => ({
      customerId: r.customerId,
      panditId: r.panditId,
      panditUserId: r.panditUserId,
      completed: r.completed,
      lastCompletedAt: new Date(r.last),
    }));
  }

  // ---------------------------------------------------------- mystery shops
  createShop(shop: NewMysteryShop, audit: AuditBuilder<MysteryShopRecord>) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(mysteryShops).values(shop).returning();
      await this.audit(tx, shop.createdBy, audit, null, row!);
      return row!;
    });
  }

  async findShop(id: string) {
    const [row] = await this.db.select().from(mysteryShops).where(eq(mysteryShops.id, id));
    return row ?? null;
  }

  listShops(q: MysteryShopQuery) {
    // Order (due_date, id) ascending; the cursor carries `ts` = the due date as a Date at 00:00Z.
    const after = q.after
      ? or(
          sql`${mysteryShops.dueDate} > ${q.after.ts.toISOString().slice(0, 10)}::date`,
          and(
            sql`${mysteryShops.dueDate} = ${q.after.ts.toISOString().slice(0, 10)}::date`,
            sql`${mysteryShops.id} > ${q.after.id}`,
          ),
        )
      : undefined;
    return this.db
      .select()
      .from(mysteryShops)
      .where(
        and(
          q.status ? eq(mysteryShops.status, q.status) : undefined,
          q.shopperUserId ? eq(mysteryShops.shopperUserId, q.shopperUserId) : undefined,
          q.panditId ? eq(mysteryShops.panditId, q.panditId) : undefined,
          after,
        ),
      )
      .orderBy(asc(mysteryShops.dueDate), asc(mysteryShops.id))
      .limit(q.limit);
  }

  private shopTransition(
    id: string,
    set: Partial<typeof mysteryShops.$inferInsert>,
    actorId: string,
    audit: AuditBuilder<MysteryShopRecord>,
  ): Promise<CrudResult<MysteryShopRecord, 'not_found' | 'not_assigned'>> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(mysteryShops).where(eq(mysteryShops.id, id)).for('update');
      if (!before) return { ok: false, reason: 'not_found' } as const;
      if (before.status !== 'assigned') return { ok: false, reason: 'not_assigned' } as const;
      const [after] = await tx.update(mysteryShops).set(set).where(eq(mysteryShops.id, id)).returning();
      await this.audit(tx, actorId, audit, before, after!);
      return { ok: true, value: after! } as const;
    });
  }

  completeShop(id: string, c: MysteryShopCompletion, actorId: string, audit: AuditBuilder<MysteryShopRecord>) {
    return this.shopTransition(
      id,
      { status: 'done', outcome: c.outcome, notes: c.notes, completedAt: c.at, flagId: c.flagId },
      actorId,
      audit,
    );
  }

  cancelShop(id: string, actorId: string, audit: AuditBuilder<MysteryShopRecord>) {
    return this.shopTransition(id, { status: 'cancelled' }, actorId, audit);
  }

  // -------------------------------------------------------------- penalties
  createPenalty(p: NewPenalty, audit: AuditBuilder<PenaltyRecord>): Promise<CrudResult<PenaltyRecord, 'duplicate'>> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(penalties).values(p).onConflictDoNothing().returning();
      if (!row) return { ok: false, reason: 'duplicate' } as const;
      await this.audit(tx, p.proposedBy, audit, null, row);
      return { ok: true, value: row } as const;
    });
  }

  async findPenalty(id: string) {
    const [row] = await this.db.select().from(penalties).where(eq(penalties.id, id));
    return row ?? null;
  }

  listPenalties(q: PenaltyQuery) {
    const older = q.after
      ? or(
          lt(penalties.createdAt, q.after.ts),
          and(eq(penalties.createdAt, q.after.ts), lt(penalties.id, q.after.id)),
        )
      : undefined;
    return this.db
      .select()
      .from(penalties)
      .where(
        and(
          q.status ? eq(penalties.status, q.status) : undefined,
          q.panditId ? eq(penalties.panditId, q.panditId) : undefined,
          older,
        ),
      )
      .orderBy(desc(penalties.createdAt), desc(penalties.id))
      .limit(q.limit);
  }

  async countApprovedSince(panditId: string, since: Date) {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(penalties)
      .where(and(eq(penalties.panditId, panditId), eq(penalties.status, 'approved'), gte(penalties.decidedAt, since)));
    return row?.n ?? 0;
  }

  decidePenalty(
    id: string,
    d: PenaltyDecision,
    audit: AuditBuilder<PenaltyRecord>,
  ): Promise<CrudResult<PenaltyRecord, 'not_found' | 'not_proposed' | 'self_approval'>> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(penalties).where(eq(penalties.id, id)).for('update');
      if (!before) return { ok: false, reason: 'not_found' } as const;
      if (before.status !== 'proposed') return { ok: false, reason: 'not_proposed' } as const;
      if (before.proposedBy === d.by) return { ok: false, reason: 'self_approval' } as const;
      const [after] = await tx
        .update(penalties)
        .set(
          d.approve
            ? {
                status: 'approved',
                decidedBy: d.by,
                decidedAt: d.at,
                decisionNote: d.note,
                step: d.step,
                kind: d.kind,
                deductionPaise: d.deductionPaise,
                rulesVersion: d.rulesVersion,
              }
            : { status: 'rejected', decidedBy: d.by, decidedAt: d.at, decisionNote: d.note },
        )
        .where(eq(penalties.id, id))
        .returning();
      await this.audit(tx, d.by, audit, before, after!);
      return { ok: true, value: after! } as const;
    });
  }

  async markApplied(id: string, at: Date) {
    await this.db
      .update(penalties)
      .set({ appliedAt: at })
      .where(and(eq(penalties.id, id), eq(penalties.status, 'approved'), sql`${penalties.appliedAt} is null`));
  }

  listUnapplied(limit: number) {
    return this.db
      .select()
      .from(penalties)
      .where(and(eq(penalties.status, 'approved'), sql`${penalties.appliedAt} is null`))
      .orderBy(asc(penalties.decidedAt))
      .limit(limit);
  }

  listApprovedForPandit(panditId: string, limit: number, after?: { ts: Date; id: string }) {
    const older = after
      ? or(
          lt(penalties.decidedAt, after.ts),
          and(eq(penalties.decidedAt, after.ts), lt(penalties.id, after.id)),
        )
      : undefined;
    return this.db
      .select()
      .from(penalties)
      .where(and(eq(penalties.panditId, panditId), eq(penalties.status, 'approved'), older))
      .orderBy(desc(penalties.decidedAt), desc(penalties.id))
      .limit(limit);
  }
}

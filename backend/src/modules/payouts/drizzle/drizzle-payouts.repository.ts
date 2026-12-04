import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { bookings, outbox } from '../../../db/schema/bookings.js';
import { pujaTypes } from '../../../db/schema/catalog.js';
import { panditBankAccounts, panditProfiles } from '../../../db/schema/pandits.js';
import {
  ledgerEntries,
  panditEarnings,
  payoutBatches,
  payoutConfig,
  payoutDeductionApplications,
  payoutDeductions,
  payouts,
  type PanditEarningRow,
  type PayoutBatchRow,
  type PayoutDeductionRow,
  type PayoutRow,
} from '../../../db/schema/payouts.js';
import { redactPii } from '../../admin/pii-mask.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
import {
  PAYOUT_JOB,
  type BatchStatus,
  type DeductionStatus,
  type EarningKind,
  type EarningStatus,
  type PayoutConfigData,
  type PayoutStatus,
} from '../constants.js';
import {
  computeEarningPaise,
  nextPayoutStatus,
  payableAtFor,
  payoutIdempotencyKey,
  planBatch,
  type PlanLine,
} from '../earning-math.js';
import {
  cancelReleasedGroup,
  payoutGroup,
  payoutReversalGroup,
  releaseGroup,
  type LedgerLine,
} from '../ledger.js';
import type {
  BatchDetail,
  BatchRecord,
  ClaimedPayout,
  CursorPage,
  DeductionRecord,
  EarningItem,
  EarningRecord,
  LedgerRecord,
  OutboxDraft,
  PayoutConfigRecord,
  PayoutRecord,
  PayoutsRepository,
  ProviderStateInput,
  ProviderStateResult,
  TxAudit,
} from '../repositories/payouts.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toEarning = (r: PanditEarningRow): EarningRecord => ({ ...r });
const toDeduction = (r: PayoutDeductionRow): DeductionRecord => ({ ...r });
const toBatch = (r: PayoutBatchRow): BatchRecord => ({
  id: r.id,
  batchKey: r.batchKey,
  status: r.status,
  payoutCount: r.payoutCount,
  totalNetPaise: r.totalNetPaise,
  createdBy: r.createdBy,
  approvedBy: r.approvedBy,
  approvedAt: r.approvedAt,
  cancelledAt: r.cancelledAt,
  cancelReason: r.cancelReason,
  createdAt: r.createdAt,
});
const toPayout = (r: PayoutRow): PayoutRecord => ({
  id: r.id,
  batchId: r.batchId,
  panditId: r.panditId,
  bankAccountId: r.bankAccountId,
  grossPaise: r.grossPaise,
  deductedPaise: r.deductedPaise,
  netPaise: r.netPaise,
  status: r.status,
  provider: r.provider,
  providerPayoutId: r.providerPayoutId,
  utr: r.utr,
  failureReason: r.failureReason,
  keySeq: r.keySeq,
  sendTries: r.sendTries,
  ledgered: r.ledgered,
  sentAt: r.sentAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

/** Keyset condition for `order by created_at desc, id desc`. */
const before = (
  createdAt: Parameters<typeof lte>[0],
  id: Parameters<typeof lte>[0],
  after?: { at: string; id: string },
): SQL | undefined =>
  after
    ? or(
        sql`${createdAt} < ${new Date(after.at)}`,
        and(sql`${createdAt} = ${new Date(after.at)}`, sql`${id} < ${after.id}`),
      )
    : undefined;

@Injectable()
export class DrizzlePayoutsRepository implements PayoutsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(q: Q, actorId: string, a: TxAudit): Promise<void> {
    await q.insert(adminAuditLog).values({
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

  private async writeLedger(q: Q, lines: LedgerLine[]): Promise<void> {
    const group = randomUUID();
    await q.insert(ledgerEntries).values(lines.map((l) => ({ ...l, entryGroup: group })));
  }

  // ===================================================================== config
  async getActiveConfig(): Promise<PayoutConfigRecord> {
    const [row] = await this.db.select().from(payoutConfig).where(eq(payoutConfig.isActive, true));
    if (!row) throw new Error('payout_config has no active version (0022 seeds one)');
    return { ...row };
  }

  async listConfigVersions(limit: number) {
    const rows = await this.db
      .select()
      .from(payoutConfig)
      .orderBy(desc(payoutConfig.version))
      .limit(limit);
    return rows.map((r) => ({ ...r }));
  }

  async saveConfig(
    data: PayoutConfigData,
    actorId: string,
    note: string | null,
    audit: { requestId: string | null; ip: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [old] = await tx
        .select()
        .from(payoutConfig)
        .where(eq(payoutConfig.isActive, true))
        .for('update');
      await tx.update(payoutConfig).set({ isActive: false }).where(eq(payoutConfig.isActive, true));
      const [row] = await tx
        .insert(payoutConfig)
        .values({ isActive: true, isPlaceholder: false, data, createdBy: actorId, note })
        .returning();
      await this.insertAudit(tx, actorId, {
        action: 'payouts.config.update',
        targetType: 'payout_config',
        targetId: String(row!.version),
        before: old?.data ?? null,
        after: data,
        ...audit,
      });
      return { ...row! };
    });
  }

  // ===================================================================== earnings
  async createEarningForBooking(bookingId: string) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId));
      if (!b?.panditId || !b.completedAt) return { created: false, earning: null };
      if (b.status !== 'completed' && b.status !== 'reviewed')
        return { created: false, earning: null };
      const [cfg] = await tx.select().from(payoutConfig).where(eq(payoutConfig.isActive, true));
      if (!cfg) throw new Error('payout_config has no active version');
      const taxable = b.quote['taxablePaise'];
      if (typeof taxable !== 'number' || !Number.isInteger(taxable)) {
        throw new Error(`booking ${bookingId} quote has no integer taxablePaise`);
      }
      const amount = computeEarningPaise(taxable, cfg.data.panditShareBps);
      const [row] = await tx
        .insert(panditEarnings)
        .values({
          panditId: b.panditId,
          bookingId,
          kind: 'earning',
          // Nothing to pay: closed at birth so it never blocks a batch or the reconcile.
          status: amount === 0 ? 'cancelled' : 'held',
          configVersion: cfg.version,
          taxablePaise: taxable,
          shareBps: cfg.data.panditShareBps,
          amountPaise: amount,
          payableAt: payableAtFor(b.completedAt, cfg.data.holdHours),
        })
        .onConflictDoNothing({ target: panditEarnings.bookingId })
        .returning();
      if (!row) {
        const [ex] = await tx
          .select()
          .from(panditEarnings)
          .where(eq(panditEarnings.bookingId, bookingId));
        return { created: false, earning: ex ? toEarning(ex) : null };
      }
      if (amount > 0) {
        await this.enqueueIn(tx, [
          {
            topic: PAYOUT_JOB.releaseHold,
            payload: { earningId: row.id },
            dedupeKey: `earning:${row.id}`,
            availableAt: row.payableAt,
          },
        ]);
      }
      return { created: true, earning: toEarning(row) };
    });
  }

  async listCompletedBookingsWithoutEarning(limit: number) {
    const rows = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          inArray(bookings.status, ['completed', 'reviewed']),
          sql`${bookings.panditId} is not null`,
          sql`${bookings.completedAt} is not null`,
          sql`not exists (select 1 from pandit_earnings e where e.booking_id = ${bookings.id})`,
        ),
      )
      .orderBy(asc(bookings.completedAt))
      .limit(limit);
    return rows.map((r) => r.id);
  }

  async releaseDue(now: Date, opts: { earningId?: string; limit?: number } = {}) {
    return this.db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(panditEarnings)
        .where(
          and(
            eq(panditEarnings.status, 'held'),
            lte(panditEarnings.payableAt, now),
            opts.earningId ? eq(panditEarnings.id, opts.earningId) : undefined,
          ),
        )
        .orderBy(asc(panditEarnings.payableAt))
        .limit(opts.limit ?? 500)
        .for('update', { skipLocked: true });
      const released: EarningRecord[] = [];
      for (const e of due) {
        const [row] = await tx
          .update(panditEarnings)
          .set({ status: 'payable' })
          .where(and(eq(panditEarnings.id, e.id), eq(panditEarnings.status, 'held')))
          .returning();
        if (!row) continue;
        await this.writeLedger(tx, releaseGroup(row));
        released.push(toEarning(row));
      }
      return { released };
    });
  }

  async listRefundedBookingsNeedingAction(limit: number) {
    const rows = await this.db.execute<{ booking_id: string }>(sql`
      select distinct e.booking_id
        from pandit_earnings e
        join bookings b on b.id = e.booking_id
       where b.status = 'refunded'
         and (e.status in ('held', 'payable', 'failed')
              or (e.status = 'paid' and not exists (
                    select 1 from payout_deductions d
                     where d.reason = 'clawback' and d.ref_type = 'booking' and d.ref_id = e.booking_id::text)))
       limit ${limit}`);
    return [...rows].map((r) => r.booking_id);
  }

  async applyRefund(bookingId: string) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId));
      if (b?.status !== 'refunded') return { cancelled: 0, clawbacks: 0 };
      const rows = await tx
        .select()
        .from(panditEarnings)
        .where(eq(panditEarnings.bookingId, bookingId))
        .for('update');
      let cancelled = 0;
      let clawbacks = 0;
      for (const e of rows) {
        if (e.status === 'held' || e.status === 'payable' || e.status === 'failed') {
          await tx
            .update(panditEarnings)
            .set({ status: 'cancelled' })
            .where(eq(panditEarnings.id, e.id));
          if (e.status === 'payable') await this.writeLedger(tx, cancelReleasedGroup(e));
          cancelled++;
        } else if (e.status === 'paid') {
          const [d] = await tx
            .insert(payoutDeductions)
            .values({
              panditId: e.panditId,
              amountPaise: e.amountPaise,
              reason: 'clawback',
              refType: 'booking',
              refId: bookingId,
            })
            .onConflictDoNothing()
            .returning({ id: payoutDeductions.id });
          if (d) clawbacks++;
        }
      }
      return { cancelled, clawbacks };
    });
  }

  async listEarnings(f: {
    panditId?: string;
    status?: EarningStatus;
    kind?: EarningKind;
    page: CursorPage;
  }): Promise<EarningItem[]> {
    const rows = await this.db
      .select({
        e: panditEarnings,
        code: bookings.code,
        pujaName: pujaTypes.nameEn,
      })
      .from(panditEarnings)
      .leftJoin(bookings, eq(bookings.id, panditEarnings.bookingId))
      .leftJoin(pujaTypes, eq(pujaTypes.id, bookings.pujaTypeId))
      .where(
        and(
          f.panditId ? eq(panditEarnings.panditId, f.panditId) : undefined,
          f.status ? eq(panditEarnings.status, f.status) : undefined,
          f.kind ? eq(panditEarnings.kind, f.kind) : undefined,
          before(panditEarnings.createdAt, panditEarnings.id, f.page.after),
        ),
      )
      .orderBy(desc(panditEarnings.createdAt), desc(panditEarnings.id))
      .limit(f.page.fetchLimit);
    return rows.map((r) => ({ ...toEarning(r.e), bookingCode: r.code, pujaName: r.pujaName }));
  }

  async earningTotals(panditId: string) {
    const [e] = await this.db
      .select({
        pending: sql<string>`coalesce(sum(${panditEarnings.amountPaise}) filter (where ${panditEarnings.status} in ('held','payable','batched','failed')), 0)`,
        paid: sql<string>`coalesce(sum(${panditEarnings.amountPaise}) filter (where ${panditEarnings.status} = 'paid'), 0)`,
      })
      .from(panditEarnings)
      .where(eq(panditEarnings.panditId, panditId));
    const [d] = await this.db
      .select({
        open: sql<string>`coalesce(sum(${payoutDeductions.amountPaise} - ${payoutDeductions.recoveredPaise}), 0)`,
      })
      .from(payoutDeductions)
      .where(and(eq(payoutDeductions.panditId, panditId), eq(payoutDeductions.status, 'open')));
    return {
      pendingPaise: Number(e?.pending ?? 0),
      paidPaise: Number(e?.paid ?? 0),
      deductionsOpenPaise: Number(d?.open ?? 0),
    };
  }

  async findPanditIdByUserId(userId: string) {
    const [row] = await this.db
      .select({ id: panditProfiles.id })
      .from(panditProfiles)
      .where(eq(panditProfiles.userId, userId));
    return row?.id ?? null;
  }

  // ===================================================================== deductions / bonuses
  async createDeduction(input: {
    panditId: string;
    amountPaise: number;
    reason: string;
    refType: string;
    refId: string;
  }) {
    const [row] = await this.db
      .insert(payoutDeductions)
      .values(input)
      .onConflictDoNothing()
      .returning();
    if (row) return { applied: true, deduction: toDeduction(row) };
    const [ex] = await this.db
      .select()
      .from(payoutDeductions)
      .where(
        and(
          eq(payoutDeductions.reason, input.reason),
          eq(payoutDeductions.refType, input.refType),
          eq(payoutDeductions.refId, input.refId),
        ),
      );
    return { applied: false, deduction: toDeduction(ex!) };
  }

  async createBonus(input: {
    panditId: string;
    amountPaise: number;
    refType: string;
    refId: string;
  }) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(panditEarnings)
        .values({
          panditId: input.panditId,
          bookingId: null,
          kind: 'bonus',
          status: 'payable',
          amountPaise: input.amountPaise,
          payableAt: new Date(),
          refType: input.refType,
          refId: input.refId,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) return { applied: false };
      await this.writeLedger(tx, releaseGroup(row));
      return { applied: true };
    });
  }

  async listDeductions(f: { panditId?: string; status?: DeductionStatus; page: CursorPage }) {
    const rows = await this.db
      .select()
      .from(payoutDeductions)
      .where(
        and(
          f.panditId ? eq(payoutDeductions.panditId, f.panditId) : undefined,
          f.status ? eq(payoutDeductions.status, f.status) : undefined,
          before(payoutDeductions.createdAt, payoutDeductions.id, f.page.after),
        ),
      )
      .orderBy(desc(payoutDeductions.createdAt), desc(payoutDeductions.id))
      .limit(f.page.fetchLimit);
    return rows.map(toDeduction);
  }

  async waiveDeduction(
    id: string,
    actorId: string,
    reason: string,
    audit: { requestId: string | null; ip: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(payoutDeductions)
        .where(eq(payoutDeductions.id, id))
        .for('update');
      if (!d) return { result: 'not_found' as const, deduction: null };
      if (d.status !== 'open') return { result: 'not_open' as const, deduction: toDeduction(d) };
      const [after] = await tx
        .update(payoutDeductions)
        .set({ status: 'waived', waivedBy: actorId, waiveReason: reason })
        .where(eq(payoutDeductions.id, id))
        .returning();
      await this.insertAudit(tx, actorId, {
        action: 'payouts.deduction.waive',
        targetType: 'payout_deduction',
        targetId: id,
        before: { status: d.status, openPaise: d.amountPaise - d.recoveredPaise },
        after: { status: 'waived', reason },
        ...audit,
      });
      return { result: 'waived' as const, deduction: toDeduction(after!) };
    });
  }

  // ===================================================================== batches
  private async detail(q: Q, id: string): Promise<BatchDetail | null> {
    const [b] = await q.select().from(payoutBatches).where(eq(payoutBatches.id, id));
    if (!b) return null;
    const ps = await q
      .select()
      .from(payouts)
      .where(eq(payouts.batchId, id))
      .orderBy(asc(payouts.createdAt), asc(payouts.id));
    return { ...toBatch(b), payouts: ps.map(toPayout) };
  }

  async createDraftBatch(input: {
    batchKey: string;
    createdBy: string | null;
    minPayoutPaise: number;
    plan?: (lines: PlanLine[]) => PlanLine[];
  }) {
    try {
      return await this.db.transaction(async (tx) => {
        const [ex] = await tx
          .select({ id: payoutBatches.id })
          .from(payoutBatches)
          .where(eq(payoutBatches.batchKey, input.batchKey));
        if (ex) return { batch: await this.detail(tx, ex.id), created: false };

        // Lock the payable rows: a concurrent builder waits, then sees them batched.
        const earn = await tx
          .select()
          .from(panditEarnings)
          .where(eq(panditEarnings.status, 'payable'))
          .orderBy(asc(panditEarnings.id))
          .for('update');
        if (earn.length === 0) return { batch: null, created: false };
        const panditIds = [...new Set(earn.map((e) => e.panditId))];
        const deds = await tx
          .select()
          .from(payoutDeductions)
          .where(
            and(inArray(payoutDeductions.panditId, panditIds), eq(payoutDeductions.status, 'open')),
          )
          .orderBy(asc(payoutDeductions.id))
          .for('update');
        const banks = await tx
          .select({ panditId: panditBankAccounts.panditId, id: panditBankAccounts.id })
          .from(panditBankAccounts)
          .where(
            and(
              inArray(panditBankAccounts.panditId, panditIds),
              eq(panditBankAccounts.status, 'verified'),
            ),
          );
        const bankByPandit = new Map(banks.map((b) => [b.panditId, b.id]));

        let lines = planBatch(
          panditIds.map((panditId) => ({
            panditId,
            earnings: earn
              .filter((e) => e.panditId === panditId)
              .map((e) => ({ id: e.id, amountPaise: e.amountPaise })),
            deductions: deds
              .filter((d) => d.panditId === panditId)
              .map((d) => ({
                id: d.id,
                remainingPaise: d.amountPaise - d.recoveredPaise,
                createdAt: d.createdAt,
              })),
            hasVerifiedBank: bankByPandit.has(panditId),
          })),
          input.minPayoutPaise,
        );
        if (input.plan) lines = input.plan(lines);
        if (lines.length === 0) return { batch: null, created: false };

        const [batch] = await tx
          .insert(payoutBatches)
          .values({
            batchKey: input.batchKey,
            createdBy: input.createdBy,
            payoutCount: lines.length,
            totalNetPaise: lines.reduce((s, l) => s + l.netPaise, 0),
          })
          .returning();
        for (const l of lines) {
          const [p] = await tx
            .insert(payouts)
            .values({
              batchId: batch!.id,
              panditId: l.panditId,
              bankAccountId: l.netPaise > 0 ? (bankByPandit.get(l.panditId) ?? null) : null,
              grossPaise: l.grossPaise,
              deductedPaise: l.deductedPaise,
              netPaise: l.netPaise,
            })
            .returning();
          await tx
            .update(panditEarnings)
            .set({ status: 'batched', payoutId: p!.id })
            .where(
              and(inArray(panditEarnings.id, l.earningIds), eq(panditEarnings.status, 'payable')),
            );
          for (const a of l.applications) {
            const d = deds.find((x) => x.id === a.deductionId)!;
            const recovered = d.recoveredPaise + a.amountPaise;
            await tx
              .update(payoutDeductions)
              .set({
                recoveredPaise: sql`${payoutDeductions.recoveredPaise} + ${a.amountPaise}`,
                status: recovered >= d.amountPaise ? 'recovered' : 'open',
              })
              .where(eq(payoutDeductions.id, d.id));
            d.recoveredPaise = recovered;
            await tx.insert(payoutDeductionApplications).values({
              deductionId: a.deductionId,
              payoutId: p!.id,
              amountPaise: a.amountPaise,
            });
          }
        }
        return { batch: await this.detail(tx, batch!.id), created: true };
      });
    } catch (err) {
      // Two builders with the same key: the loser reads the winner's batch.
      if (uniqueViolationConstraint(err) === 'payout_batches_key') {
        const [ex] = await this.db
          .select({ id: payoutBatches.id })
          .from(payoutBatches)
          .where(eq(payoutBatches.batchKey, input.batchKey));
        return { batch: ex ? await this.detail(this.db, ex.id) : null, created: false };
      }
      throw err;
    }
  }

  getBatch(id: string) {
    return this.detail(this.db, id);
  }

  async listBatches(f: { status?: BatchStatus; page: CursorPage }) {
    const rows = await this.db
      .select()
      .from(payoutBatches)
      .where(
        and(
          f.status ? eq(payoutBatches.status, f.status) : undefined,
          before(payoutBatches.createdAt, payoutBatches.id, f.page.after),
        ),
      )
      .orderBy(desc(payoutBatches.createdAt), desc(payoutBatches.id))
      .limit(f.page.fetchLimit);
    return rows.map(toBatch);
  }

  /** Settles a payout row (earnings paid + ledger group once). */
  private async settle(tx: Q, p: PayoutRow): Promise<void> {
    await tx
      .update(panditEarnings)
      .set({ status: 'paid' })
      .where(
        and(
          eq(panditEarnings.payoutId, p.id),
          inArray(panditEarnings.status, ['batched', 'failed']),
        ),
      );
    if (!p.ledgered) {
      await this.writeLedger(tx, payoutGroup(p));
      await tx.update(payouts).set({ ledgered: true }).where(eq(payouts.id, p.id));
    }
  }

  private async refreshBatch(tx: Q, batchId: string): Promise<void> {
    const [b] = await tx.select().from(payoutBatches).where(eq(payoutBatches.id, batchId));
    if (b?.status !== 'approved') return;
    const open = await tx
      .select({ id: payouts.id })
      .from(payouts)
      .where(
        and(
          eq(payouts.batchId, batchId),
          sql`${payouts.status} not in ('processed', 'reversed', 'cancelled')`,
        ),
      )
      .limit(1);
    if (open.length === 0) {
      await tx
        .update(payoutBatches)
        .set({ status: 'completed' })
        .where(eq(payoutBatches.id, batchId));
    }
  }

  async approveBatch(
    id: string,
    actorId: string,
    audit: { requestId: string | null; ip: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx
        .select()
        .from(payoutBatches)
        .where(eq(payoutBatches.id, id))
        .for('update');
      if (!b) return { result: 'not_found' as const, batch: null };
      if (b.status !== 'draft')
        return { result: 'not_draft' as const, batch: await this.detail(tx, id) };
      await this.insertAudit(tx, actorId, {
        action: 'payouts.batch.approve',
        targetType: 'payout_batch',
        targetId: id,
        before: { status: 'draft' },
        after: { status: 'approved', payoutCount: b.payoutCount, totalNetPaise: b.totalNetPaise },
        ...audit,
      });
      await tx
        .update(payoutBatches)
        .set({ status: 'approved', approvedBy: actorId, approvedAt: new Date() })
        .where(eq(payoutBatches.id, id));
      const ps = await tx.select().from(payouts).where(eq(payouts.batchId, id)).for('update');
      const drafts: OutboxDraft[] = [];
      for (const p of ps) {
        if (p.netPaise === 0) {
          const [row] = await tx
            .update(payouts)
            .set({ status: 'processed' })
            .where(eq(payouts.id, p.id))
            .returning();
          await this.settle(tx, row!);
        } else {
          drafts.push({
            topic: PAYOUT_JOB.send,
            payload: { payoutId: p.id },
            dedupeKey: `payout-send:${p.id}:${p.keySeq}:0`,
          });
        }
      }
      await this.enqueueIn(tx, drafts);
      await this.refreshBatch(tx, id);
      return { result: 'approved' as const, batch: await this.detail(tx, id) };
    });
  }

  /** Earnings back to payable, deduction applications reversed. */
  private async release(tx: Q, payoutId: string): Promise<void> {
    await tx
      .update(panditEarnings)
      .set({ status: 'payable', payoutId: null })
      .where(eq(panditEarnings.payoutId, payoutId));
    const apps = await tx
      .select()
      .from(payoutDeductionApplications)
      .where(eq(payoutDeductionApplications.payoutId, payoutId));
    for (const a of apps) {
      await tx
        .update(payoutDeductions)
        .set({
          recoveredPaise: sql`${payoutDeductions.recoveredPaise} - ${a.amountPaise}`,
          status: sql`case when ${payoutDeductions.status} = 'recovered' then 'open' else ${payoutDeductions.status} end`,
        })
        .where(eq(payoutDeductions.id, a.deductionId));
    }
    await tx
      .delete(payoutDeductionApplications)
      .where(eq(payoutDeductionApplications.payoutId, payoutId));
  }

  async cancelBatch(
    id: string,
    actorId: string,
    reason: string | null,
    audit: { requestId: string | null; ip: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx
        .select()
        .from(payoutBatches)
        .where(eq(payoutBatches.id, id))
        .for('update');
      if (!b) return { result: 'not_found' as const, batch: null };
      if (b.status !== 'draft')
        return { result: 'not_draft' as const, batch: await this.detail(tx, id) };
      await this.insertAudit(tx, actorId, {
        action: 'payouts.batch.cancel',
        targetType: 'payout_batch',
        targetId: id,
        before: { status: 'draft' },
        after: { status: 'cancelled', reason },
        ...audit,
      });
      const ps = await tx.select().from(payouts).where(eq(payouts.batchId, id)).for('update');
      for (const p of ps) {
        await this.release(tx, p.id);
        await tx.update(payouts).set({ status: 'cancelled' }).where(eq(payouts.id, p.id));
      }
      await tx
        .update(payoutBatches)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason })
        .where(eq(payoutBatches.id, id));
      return { result: 'cancelled' as const, batch: await this.detail(tx, id) };
    });
  }

  // ===================================================================== payouts
  async getPayout(id: string) {
    const [p] = await this.db.select().from(payouts).where(eq(payouts.id, id));
    return p ? toPayout(p) : null;
  }

  async listPayouts(f: {
    status?: PayoutStatus;
    panditId?: string;
    batchId?: string;
    page: CursorPage;
  }) {
    const rows = await this.db
      .select()
      .from(payouts)
      .where(
        and(
          f.status ? eq(payouts.status, f.status) : undefined,
          f.panditId ? eq(payouts.panditId, f.panditId) : undefined,
          f.batchId ? eq(payouts.batchId, f.batchId) : undefined,
          before(payouts.createdAt, payouts.id, f.page.after),
        ),
      )
      .orderBy(desc(payouts.createdAt), desc(payouts.id))
      .limit(f.page.fetchLimit);
    return rows.map(toPayout);
  }

  async claimForSend(id: string): Promise<{ claimed: ClaimedPayout | null; reason?: string }> {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(payouts).where(eq(payouts.id, id)).for('update');
      if (!p) return { claimed: null, reason: 'not_found' };
      const [b] = await tx.select().from(payoutBatches).where(eq(payoutBatches.id, p.batchId));
      if (b?.status !== 'approved') return { claimed: null, reason: 'batch_not_approved' };
      if (p.netPaise === 0) return { claimed: null, reason: 'nothing_to_send' };
      const sendable = p.status === 'scheduled' || (p.status === 'sending' && p.sendTries < 2);
      if (!sendable) return { claimed: null, reason: `status_${p.status}` };
      const [bank] = await tx
        .select()
        .from(panditBankAccounts)
        .where(
          and(
            eq(panditBankAccounts.panditId, p.panditId),
            eq(panditBankAccounts.status, 'verified'),
          ),
        );
      if (!bank) return { claimed: null, reason: 'no_verified_bank' };
      const [row] = await tx
        .update(payouts)
        .set({ status: 'sending', sendTries: p.sendTries + 1, sentAt: p.sentAt ?? new Date() })
        .where(eq(payouts.id, id))
        .returning();
      return {
        claimed: {
          payout: toPayout(row!),
          bank: {
            bankAccountId: bank.id,
            holder: bank.accountHolder,
            accountNumberEnc: bank.accountNumberEnc,
            ifsc: bank.ifsc,
          },
          idempotencyKey: payoutIdempotencyKey(p.id, p.keySeq),
        },
      };
    });
  }

  private async transition(
    tx: Q,
    p: PayoutRow,
    next: PayoutStatus,
    utr: string | null,
    reason: string | null,
  ): Promise<PayoutRow> {
    const [row] = await tx
      .update(payouts)
      .set({
        status: next,
        ...(utr ? { utr } : {}),
        ...(reason ? { failureReason: reason } : {}),
      })
      .where(eq(payouts.id, p.id))
      .returning();
    if (next === 'processed') await this.settle(tx, row!);
    if (next === 'failed') {
      await tx
        .update(panditEarnings)
        .set({ status: 'failed' })
        .where(and(eq(panditEarnings.payoutId, p.id), eq(panditEarnings.status, 'batched')));
    }
    if (next === 'reversed') {
      if (p.status === 'processed' && p.ledgered) {
        await this.writeLedger(tx, payoutReversalGroup(p));
        await tx.update(payouts).set({ ledgered: false }).where(eq(payouts.id, p.id));
      }
      await this.release(tx, p.id);
    }
    await this.refreshBatch(tx, p.batchId);
    return row!;
  }

  async applyProviderState(input: ProviderStateInput): Promise<ProviderStateResult> {
    return this.db.transaction(async (tx) => {
      let p: PayoutRow | undefined;
      if (input.providerPayoutId) {
        [p] = await tx
          .select()
          .from(payouts)
          .where(eq(payouts.providerPayoutId, input.providerPayoutId))
          .for('update');
      }
      if (!p && input.reference && UUID.test(input.reference)) {
        [p] = await tx.select().from(payouts).where(eq(payouts.id, input.reference)).for('update');
      }
      if (!p) return { payout: null, changed: false };
      if (
        p.providerPayoutId &&
        input.providerPayoutId &&
        p.providerPayoutId !== input.providerPayoutId
      ) {
        return { payout: toPayout(p), changed: false };
      }
      const bind: Partial<PayoutRow> = {};
      if (!p.providerPayoutId && input.providerPayoutId)
        bind.providerPayoutId = input.providerPayoutId;
      if (p.provider === 'none') bind.provider = input.provider;
      if (Object.keys(bind).length > 0) {
        [p] = await tx.update(payouts).set(bind).where(eq(payouts.id, p.id)).returning();
      }
      const next = nextPayoutStatus(p!.status, input.status);
      if (!next) {
        if (p!.status === 'processed' && input.status === 'processed' && !p!.utr && input.utr) {
          const [row] = await tx
            .update(payouts)
            .set({ utr: input.utr })
            .where(eq(payouts.id, p!.id))
            .returning();
          return { payout: toPayout(row!), changed: false };
        }
        return { payout: toPayout(p!), changed: false };
      }
      const row = await this.transition(tx, p!, next, input.utr, input.failureReason);
      return { payout: toPayout(row), changed: true };
    });
  }

  async markPayoutFailed(id: string, reason: string) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(payouts).where(eq(payouts.id, id)).for('update');
      if (!p) return null;
      if (!nextPayoutStatus(p.status, 'failed')) return toPayout(p);
      return toPayout(await this.transition(tx, p, 'failed', null, reason));
    });
  }

  async retryPayout(
    id: string,
    actorId: string,
    audit: { requestId: string | null; ip: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(payouts).where(eq(payouts.id, id)).for('update');
      if (!p) return { result: 'not_found' as const, payout: null };
      const [b] = await tx.select().from(payoutBatches).where(eq(payoutBatches.id, p.batchId));
      const retryable =
        (p.status === 'failed' || p.status === 'sending') && b?.status === 'approved';
      if (!retryable) return { result: 'not_retryable' as const, payout: toPayout(p) };
      await this.insertAudit(tx, actorId, {
        action: 'payouts.payout.retry',
        targetType: 'payout',
        targetId: id,
        before: { status: p.status, keySeq: p.keySeq },
        after: { sameKey: p.status === 'sending' },
        ...audit,
      });
      const failed = p.status === 'failed';
      const [row] = await tx
        .update(payouts)
        .set(
          failed
            ? {
                keySeq: p.keySeq + 1,
                providerPayoutId: null,
                failureReason: null,
                status: 'scheduled',
                sendTries: 0,
              }
            : { status: 'sending', sendTries: 0 },
        )
        .where(eq(payouts.id, id))
        .returning();
      if (failed) {
        await tx
          .update(panditEarnings)
          .set({ status: 'batched' })
          .where(and(eq(panditEarnings.payoutId, id), eq(panditEarnings.status, 'failed')));
      }
      await this.enqueueIn(tx, [
        {
          topic: PAYOUT_JOB.send,
          payload: { payoutId: id },
          dedupeKey: `payout-send:${id}:${row!.keySeq}:${randomUUID()}`,
        },
      ]);
      return { result: 'retried' as const, payout: toPayout(row!) };
    });
  }

  async listPayoutsToSend(limit: number) {
    const rows = await this.db
      .select({ p: payouts })
      .from(payouts)
      .innerJoin(payoutBatches, eq(payoutBatches.id, payouts.batchId))
      .where(
        and(
          eq(payouts.status, 'scheduled'),
          eq(payoutBatches.status, 'approved'),
          sql`${payouts.netPaise} > 0`,
        ),
      )
      .orderBy(asc(payouts.createdAt))
      .limit(limit);
    return rows.map((r) => toPayout(r.p));
  }

  async listPayoutsInFlight(olderThan: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(payouts)
      .where(
        and(
          inArray(payouts.status, ['queued', 'processing']),
          sql`${payouts.providerPayoutId} is not null`,
          lte(payouts.updatedAt, olderThan),
        ),
      )
      .orderBy(asc(payouts.updatedAt))
      .limit(limit);
    return rows.map(toPayout);
  }

  // ===================================================================== ledger
  async listLedger(f: {
    account?: string;
    refId?: string;
    page: CursorPage;
  }): Promise<LedgerRecord[]> {
    const rows = await this.db
      .select()
      .from(ledgerEntries)
      .where(
        and(
          f.account ? eq(ledgerEntries.account, f.account) : undefined,
          f.refId ? eq(ledgerEntries.refId, f.refId) : undefined,
          f.page.after ? sql`${ledgerEntries.id} < ${Number(f.page.after.id)}` : undefined,
        ),
      )
      .orderBy(desc(ledgerEntries.id))
      .limit(f.page.fetchLimit);
    return rows.map((r) => ({ ...r }));
  }

  async ledgerBalances() {
    const rows = await this.db.execute<{ kind: string; debit: string; credit: string }>(sql`
      select split_part(account, ':', 1) as kind,
             coalesce(sum(debit_paise), 0)::text as debit,
             coalesce(sum(credit_paise), 0)::text as credit
        from ledger_entries group by 1 order by 1`);
    return [...rows].map((r) => ({
      accountKind: r.kind,
      debitPaise: Number(r.debit),
      creditPaise: Number(r.credit),
    }));
  }
}

import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { outbox } from '../../../db/schema/bookings.js';
import {
  chadawaConfig,
  chadawaOfferings,
  chadawaQuotes,
  chadawaReceiptCounters,
  chadawaReceipts,
  chadawaTransactions,
  type ChadawaConfigRow,
  type ChadawaOfferingRow,
  type ChadawaQuoteRow,
  type ChadawaReceiptRow,
  type ChadawaTransactionRow,
} from '../../../db/schema/temples.js';
import { redactPii } from '../../admin/pii-mask.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
import type { ChadawaConfigData } from '../config.js';
import { formatReceiptNumber } from '../receipts/receipt-number.js';
import type {
  AdminListQuery,
  AuditBuilder,
  CaptureInput,
  ChadawaConfigRecord,
  ChadawaRepository,
  CreateTransactionResult,
  NewOffering,
  NewQuote,
  NewTransaction,
  OfferingPatch,
  OfferingRecord,
  OutboxDraft,
  OwnedListQuery,
  QuoteRecord,
  ReceiptDraft,
  ReceiptRecord,
  TransactionRecord,
  TransferUpdate,
  TxAudit,
} from '../repositories/chadawa.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const lockKeyOf = (key: string) => sql`select pg_advisory_xact_lock(hashtext(${key}))`;
const toOffering = (r: ChadawaOfferingRow): OfferingRecord => ({ ...r });
const toConfig = (r: ChadawaConfigRow): ChadawaConfigRecord => ({
  ...r,
  data: r.data as unknown as ChadawaConfigData,
});
const toQuote = (r: ChadawaQuoteRow): QuoteRecord => ({ ...r });
const toTx = (r: ChadawaTransactionRow): TransactionRecord => ({ ...r });
const toReceipt = (r: ChadawaReceiptRow): ReceiptRecord => ({
  id: r.id,
  transactionId: r.transactionId,
  number: r.number,
  storageKey: r.storageKey,
  issuedAt: r.issuedAt,
  emailedAt: r.emailedAt,
});

/** Newest first, keyset on (created_at, id). The cursor carries the exact ISO instant. */
const newestFirstBefore = (after?: { at: string; id: string }): SQL | undefined =>
  after
    ? or(
        lt(chadawaTransactions.createdAt, new Date(after.at)),
        and(
          eq(chadawaTransactions.createdAt, new Date(after.at)),
          lt(chadawaTransactions.id, after.id),
        ),
      )
    : undefined;

@Injectable()
export class DrizzleChadawaRepository implements ChadawaRepository {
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

  async writeAudit(actorId: string, audit: TxAudit): Promise<void> {
    await this.db.transaction((tx) => this.insertAudit(tx, actorId, audit));
  }

  // ===================================================================== offerings
  async listOfferings(templeId: string, opts: { activeOnly?: boolean } = {}) {
    const rows = await this.db
      .select()
      .from(chadawaOfferings)
      .where(
        and(
          eq(chadawaOfferings.templeId, templeId),
          opts.activeOnly ? eq(chadawaOfferings.isActive, true) : undefined,
        ),
      )
      .orderBy(asc(chadawaOfferings.sort), asc(chadawaOfferings.name));
    return rows.map(toOffering);
  }

  async findOffering(id: string) {
    const [row] = await this.db.select().from(chadawaOfferings).where(eq(chadawaOfferings.id, id));
    return row ? toOffering(row) : null;
  }

  async createOffering(input: NewOffering, actorId: string, audit: AuditBuilder<OfferingRecord>) {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(chadawaOfferings).values(input).returning();
        const rec = toOffering(row!);
        await this.insertAudit(tx, actorId, audit(null, rec));
        return rec;
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) !== undefined) return null;
      throw err;
    }
  }

  async updateOffering(
    id: string,
    patch: OfferingPatch,
    actorId: string,
    audit: AuditBuilder<OfferingRecord>,
  ) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(chadawaOfferings)
          .where(eq(chadawaOfferings.id, id))
          .for('update');
        if (!before) return null;
        const [after] = await tx
          .update(chadawaOfferings)
          .set({ ...patch, updatedAt: sql`now()` })
          .where(eq(chadawaOfferings.id, id))
          .returning();
        await this.insertAudit(tx, actorId, audit(toOffering(before), toOffering(after!)));
        return toOffering(after!);
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) !== undefined) return 'slug_taken' as const;
      throw err;
    }
  }

  async deleteOffering(id: string, actorId: string, audit: AuditBuilder<OfferingRecord>) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .delete(chadawaOfferings)
          .where(eq(chadawaOfferings.id, id))
          .returning();
        if (!before) return 'not_found' as const;
        await this.insertAudit(tx, actorId, audit(toOffering(before), null));
        return 'deleted' as const;
      });
    } catch (err) {
      // quotes / transactions reference it: ON DELETE RESTRICT raises 23001 (restrict_violation), NO ACTION raises 23503.
      const code = pgErrorCode(err);
      if (code === '23001' || code === '23503') return 'in_use' as const;
      throw err;
    }
  }

  // ===================================================================== config
  async getActiveConfig() {
    const [row] = await this.db
      .select()
      .from(chadawaConfig)
      .where(eq(chadawaConfig.isActive, true));
    return row ? toConfig(row) : null;
  }

  async listConfigHistory(limit: number) {
    const rows = await this.db
      .select({
        version: chadawaConfig.version,
        isActive: chadawaConfig.isActive,
        isPlaceholder: chadawaConfig.isPlaceholder,
        createdBy: chadawaConfig.createdBy,
        createdAt: chadawaConfig.createdAt,
        note: chadawaConfig.note,
      })
      .from(chadawaConfig)
      .orderBy(desc(chadawaConfig.version))
      .limit(limit);
    return rows;
  }

  async findConfig(version: number) {
    const [row] = await this.db
      .select()
      .from(chadawaConfig)
      .where(eq(chadawaConfig.version, version));
    return row ? toConfig(row) : null;
  }

  async putConfig(
    input: { data: ChadawaConfigData; isPlaceholder: boolean; note: string | null },
    actorId: string,
    audit: AuditBuilder<ChadawaConfigRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      await tx.execute(lockKeyOf('chadawa-config'));
      const [beforeRow] = await tx
        .select()
        .from(chadawaConfig)
        .where(eq(chadawaConfig.isActive, true));
      await tx
        .update(chadawaConfig)
        .set({ isActive: false })
        .where(eq(chadawaConfig.isActive, true));
      const [row] = await tx
        .insert(chadawaConfig)
        .values({
          isActive: true,
          isPlaceholder: input.isPlaceholder,
          data: input.data,
          createdBy: actorId,
          note: input.note,
        })
        .returning();
      const rec = toConfig(row!);
      await this.insertAudit(tx, actorId, audit(beforeRow ? toConfig(beforeRow) : null, rec));
      return rec;
    });
  }

  // ===================================================================== quotes
  async createQuote(input: NewQuote) {
    const [row] = await this.db.insert(chadawaQuotes).values(input).returning();
    return toQuote(row!);
  }

  async findQuote(id: string) {
    const [row] = await this.db.select().from(chadawaQuotes).where(eq(chadawaQuotes.id, id));
    return row ? toQuote(row) : null;
  }

  // ===================================================================== transactions
  async createTransaction(input: NewTransaction): Promise<CreateTransactionResult> {
    try {
      const [row] = await this.db.insert(chadawaTransactions).values(input).returning();
      return { ok: true, transaction: toTx(row!) };
    } catch (err) {
      const c = uniqueViolationConstraint(err);
      if (c === 'chadawa_transactions_quote_key') return { ok: false, reason: 'quote_taken' };
      if (c === 'chadawa_transactions_reference_key')
        return { ok: false, reason: 'reference_taken' };
      throw err;
    }
  }

  private async txWhere(where: SQL): Promise<TransactionRecord | null> {
    const [row] = await this.db.select().from(chadawaTransactions).where(where);
    return row ? toTx(row) : null;
  }

  findTransaction(id: string) {
    return this.txWhere(eq(chadawaTransactions.id, id));
  }
  findOwnedTransaction(userId: string, id: string) {
    return this.txWhere(
      and(eq(chadawaTransactions.id, id), eq(chadawaTransactions.userId, userId))!,
    );
  }
  findTransactionByQuote(quoteId: string) {
    return this.txWhere(eq(chadawaTransactions.quoteId, quoteId));
  }
  findTransactionByOrderId(orderId: string) {
    return this.txWhere(eq(chadawaTransactions.providerOrderId, orderId));
  }
  findTransactionByPaymentId(paymentId: string) {
    return this.txWhere(eq(chadawaTransactions.providerPaymentId, paymentId));
  }
  findTransactionByTransferId(transferId: string) {
    return this.txWhere(eq(chadawaTransactions.transferId, transferId));
  }
  findTransactionByReference(reference: string) {
    return this.txWhere(eq(chadawaTransactions.reference, reference));
  }

  async listOwned(q: OwnedListQuery) {
    const rows = await this.db
      .select()
      .from(chadawaTransactions)
      .where(
        and(
          eq(chadawaTransactions.userId, q.userId),
          inArray(chadawaTransactions.status, ['paid', 'refunded']),
          newestFirstBefore(q.after),
        ),
      )
      .orderBy(desc(chadawaTransactions.createdAt), desc(chadawaTransactions.id))
      .limit(q.limit);
    return rows.map(toTx);
  }

  async listForAdmin(q: AdminListQuery) {
    const rows = await this.db
      .select()
      .from(chadawaTransactions)
      .where(
        and(
          q.templeId ? eq(chadawaTransactions.templeId, q.templeId) : undefined,
          q.status ? eq(chadawaTransactions.status, q.status) : undefined,
          newestFirstBefore(q.after),
        ),
      )
      .orderBy(desc(chadawaTransactions.createdAt), desc(chadawaTransactions.id))
      .limit(q.limit);
    return rows.map(toTx);
  }

  async markCaptured(id: string, capture: CaptureInput, drafts: OutboxDraft[]) {
    try {
      return await this.db.transaction(async (tx) => {
        // ONE guarded update: two racing callers produce one winner.
        const [won] = await tx
          .update(chadawaTransactions)
          .set({
            status: 'paid',
            providerPaymentId: capture.providerPaymentId,
            method: capture.method,
            capturedAt: capture.capturedAt,
            failureCode: null,
            failureReason: null,
          })
          .where(
            and(
              eq(chadawaTransactions.id, id),
              inArray(chadawaTransactions.status, ['created', 'failed']),
            ),
          )
          .returning();
        if (won) {
          await this.enqueueIn(tx, drafts);
          return { transaction: toTx(won), changed: true };
        }
        const [cur] = await tx
          .select()
          .from(chadawaTransactions)
          .where(eq(chadawaTransactions.id, id));
        if (cur?.status === 'paid' && cur.providerPaymentId === capture.providerPaymentId) {
          return { transaction: toTx(cur), changed: false };
        }
        return null;
      });
    } catch (err) {
      // The payment id already belongs to another row: never applied twice.
      if (uniqueViolationConstraint(err) === 'chadawa_transactions_payment_key') return null;
      throw err;
    }
  }

  async markFailed(
    id: string,
    f: {
      providerPaymentId: string | null;
      method: string | null;
      code: string | null;
      reason: string | null;
    },
  ) {
    const [row] = await this.db
      .update(chadawaTransactions)
      .set({
        status: 'failed',
        method: f.method ?? sql`${chadawaTransactions.method}`,
        failureCode: f.code,
        failureReason: f.reason,
      })
      .where(
        and(
          eq(chadawaTransactions.id, id),
          inArray(chadawaTransactions.status, ['created', 'failed']),
        ),
      )
      .returning();
    return row ? toTx(row) : null;
  }

  async applyTransfer(id: string, u: TransferUpdate) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx
        .select()
        .from(chadawaTransactions)
        .where(eq(chadawaTransactions.id, id))
        .for('update');
      if (!cur) return null;
      // A reversed transfer never goes back (a late `processed` after our own reversal).
      const status =
        cur.transferStatus !== 'reversed' || u.status === 'reversed'
          ? u.status
          : cur.transferStatus;
      const transferId = u.transferId && !cur.transferId ? u.transferId : cur.transferId;
      const error =
        u.status === 'processed' ? null : u.error !== undefined ? u.error : cur.transferError;
      if (
        status === cur.transferStatus &&
        transferId === cur.transferId &&
        error === cur.transferError
      ) {
        return { transaction: toTx(cur), changed: false };
      }
      const [row] = await tx
        .update(chadawaTransactions)
        .set({ transferStatus: status, transferId, transferError: error })
        .where(eq(chadawaTransactions.id, id))
        .returning();
      return { transaction: toTx(row!), changed: true };
    });
  }

  async recordTransferReversed(
    id: string,
    reversedPaise: number,
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(chadawaTransactions)
        .where(eq(chadawaTransactions.id, id))
        .for('update');
      if (!before) return null;
      const [after] = await tx
        .update(chadawaTransactions)
        .set({
          transferStatus: 'reversed',
          transferReversedPaise: reversedPaise,
          refundError: null,
        })
        .where(eq(chadawaTransactions.id, id))
        .returning();
      await this.insertAudit(tx, actorId, audit(toTx(before), toTx(after!)));
      return toTx(after!);
    });
  }

  async recordRefundFailure(
    id: string,
    error: string,
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(chadawaTransactions)
        .where(eq(chadawaTransactions.id, id))
        .for('update');
      if (!before) return null;
      const [after] = await tx
        .update(chadawaTransactions)
        .set({ refundError: error.slice(0, 500) })
        .where(eq(chadawaTransactions.id, id))
        .returning();
      await this.insertAudit(tx, actorId, audit(toTx(before), toTx(after!)));
      return toTx(after!);
    });
  }

  async completeRefund(
    id: string,
    refund: { providerRefundId: string; refundedPaise: number; reason: string; at: Date },
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(chadawaTransactions)
        .where(eq(chadawaTransactions.id, id))
        .for('update');
      if (!before) return null;
      // Guarded like the SQL checks: only a paid row whose transfer is back (reversed) or never left (failed).
      const [after] = await tx
        .update(chadawaTransactions)
        .set({
          status: 'refunded',
          refundedPaise: refund.refundedPaise,
          refundProviderId: refund.providerRefundId,
          refundReason: refund.reason,
          refundedAt: refund.at,
          refundedBy: actorId,
          refundError: null,
        })
        .where(
          and(
            eq(chadawaTransactions.id, id),
            eq(chadawaTransactions.status, 'paid'),
            inArray(chadawaTransactions.transferStatus, ['reversed', 'failed']),
          ),
        )
        .returning();
      if (!after) return null;
      await this.insertAudit(tx, actorId, audit(toTx(before), toTx(after)));
      return toTx(after);
    });
  }

  // ===================================================================== receipts
  async findReceipt(transactionId: string) {
    const [row] = await this.db
      .select()
      .from(chadawaReceipts)
      .where(eq(chadawaReceipts.transactionId, transactionId));
    return row ? toReceipt(row) : null;
  }

  async issueReceipt(
    transactionId: string,
    fiscalYear: string,
    issuedAt: Date,
    produce: (number: string) => Promise<ReceiptDraft>,
  ) {
    const quick = await this.findReceipt(transactionId);
    if (quick) return { receipt: quick, created: false };
    return this.db.transaction(async (tx) => {
      // Serialises numbering for this fiscal year (and two jobs racing on one offering). Held until commit.
      await tx.execute(lockKeyOf(`chadawa-receipt-number:${fiscalYear}`));
      const [again] = await tx
        .select()
        .from(chadawaReceipts)
        .where(eq(chadawaReceipts.transactionId, transactionId));
      if (again) return { receipt: toReceipt(again), created: false };
      const [counter] = await tx
        .insert(chadawaReceiptCounters)
        .values({ fiscalYear, lastNumber: 1 })
        .onConflictDoUpdate({
          target: chadawaReceiptCounters.fiscalYear,
          set: { lastNumber: sql`${chadawaReceiptCounters.lastNumber} + 1` },
        })
        .returning();
      const number = formatReceiptNumber(fiscalYear, counter!.lastNumber);
      // Renders and stores the PDF. If it throws, the counter bump rolls back with this transaction: no gap.
      const draft = await produce(number);
      const [row] = await tx
        .insert(chadawaReceipts)
        .values({ transactionId, number, issuedAt, storageKey: draft.storageKey })
        .returning();
      return { receipt: toReceipt(row!), created: true };
    });
  }

  async markReceiptEmailed(transactionId: string, at: Date) {
    await this.db
      .update(chadawaReceipts)
      .set({ emailedAt: at })
      .where(
        and(eq(chadawaReceipts.transactionId, transactionId), isNull(chadawaReceipts.emailedAt)),
      );
  }

  // ===================================================================== ops
  async listOpenTransfers(capturedBefore: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(chadawaTransactions)
      .where(
        and(
          eq(chadawaTransactions.status, 'paid'),
          ne(chadawaTransactions.transferStatus, 'processed'),
          ne(chadawaTransactions.transferStatus, 'reversed'),
          lt(chadawaTransactions.capturedAt, capturedBefore),
        ),
      )
      .orderBy(asc(chadawaTransactions.capturedAt))
      .limit(limit);
    return rows.map(toTx);
  }

  async listPaidWithoutReceipt(from: Date, before: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(chadawaTransactions)
      .where(
        and(
          eq(chadawaTransactions.status, 'paid'),
          gte(chadawaTransactions.capturedAt, from),
          lt(chadawaTransactions.capturedAt, before),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(chadawaReceipts)
              .where(eq(chadawaReceipts.transactionId, chadawaTransactions.id)),
          ),
        ),
      )
      .orderBy(asc(chadawaTransactions.capturedAt))
      .limit(limit);
    return rows.map(toTx);
  }
}

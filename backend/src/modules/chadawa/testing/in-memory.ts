/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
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
import type { ChadawaConfigData } from '../config.js';

/** Where outbox rows go: the bookings in-memory repository in the kit (one shared `outbox`, like production). */
export interface OutboxSink {
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

const newestFirst = (a: TransactionRecord, b: TransactionRecord) =>
  b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id);
const beforeCursor = (t: TransactionRecord, after?: { at: string; id: string }) =>
  !after ||
  t.createdAt.toISOString() < after.at ||
  (t.createdAt.toISOString() === after.at && t.id < after.id);

/** In-memory chadawa for unit and e2e tests (the Drizzle repository mirrors it). */
export class InMemoryChadawaRepository implements ChadawaRepository {
  readonly offerings = new Map<string, OfferingRecord>();
  readonly configs: ChadawaConfigRecord[] = [];
  readonly quotes = new Map<string, QuoteRecord>();
  readonly transactions = new Map<string, TransactionRecord>();
  readonly receipts = new Map<string, ReceiptRecord>();
  readonly counters = new Map<string, number>();
  readonly audits: ({ actorId: string | null } & TxAudit)[] = [];
  now: () => Date = () => new Date();
  private configSeq = 0;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly outbox: OutboxSink) {}

  private audit(actorId: string | null, a: TxAudit) {
    this.audits.push({ actorId, ...structuredClone(a) });
  }

  // ------------------------------------------------------------------ offerings
  async listOfferings(templeId: string, opts: { activeOnly?: boolean } = {}) {
    return [...this.offerings.values()]
      .filter((o) => o.templeId === templeId && (!opts.activeOnly || o.isActive))
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
      .map((o) => structuredClone(o));
  }

  async findOffering(id: string) {
    const o = this.offerings.get(id);
    return o ? structuredClone(o) : null;
  }

  async createOffering(input: NewOffering, actorId: string, audit: AuditBuilder<OfferingRecord>) {
    if (
      [...this.offerings.values()].some(
        (o) => o.templeId === input.templeId && o.slug === input.slug,
      )
    ) {
      return null;
    }
    const now = this.now();
    const row: OfferingRecord = {
      id: randomUUID(),
      ...structuredClone(input),
      createdAt: now,
      updatedAt: now,
    };
    this.offerings.set(row.id, row);
    this.audit(actorId, audit(null, structuredClone(row)));
    return structuredClone(row);
  }

  async updateOffering(
    id: string,
    patch: OfferingPatch,
    actorId: string,
    audit: AuditBuilder<OfferingRecord>,
  ) {
    const cur = this.offerings.get(id);
    if (!cur) return null;
    if (
      patch.slug &&
      [...this.offerings.values()].some(
        (o) => o.id !== id && o.templeId === cur.templeId && o.slug === patch.slug,
      )
    ) {
      return 'slug_taken' as const;
    }
    const before = structuredClone(cur);
    Object.assign(cur, structuredClone(patch), { updatedAt: this.now() });
    this.audit(actorId, audit(before, structuredClone(cur)));
    return structuredClone(cur);
  }

  async deleteOffering(id: string, actorId: string, audit: AuditBuilder<OfferingRecord>) {
    const cur = this.offerings.get(id);
    if (!cur) return 'not_found' as const;
    const used =
      [...this.quotes.values()].some((q) => q.offeringId === id) ||
      [...this.transactions.values()].some((t) => t.offeringId === id);
    if (used) return 'in_use' as const;
    this.offerings.delete(id);
    this.audit(actorId, audit(structuredClone(cur), null));
    return 'deleted' as const;
  }

  // ------------------------------------------------------------------ config
  /** Test/dev seed: what 0014 inserts. */
  seedConfig(data: ChadawaConfigData, isPlaceholder = false): ChadawaConfigRecord {
    for (const c of this.configs) c.isActive = false;
    const row: ChadawaConfigRecord = {
      version: ++this.configSeq,
      isActive: true,
      isPlaceholder,
      data: structuredClone(data),
      createdBy: null,
      createdAt: this.now(),
      note: null,
    };
    this.configs.push(row);
    return structuredClone(row);
  }

  async getActiveConfig() {
    const c = this.configs.find((x) => x.isActive);
    return c ? structuredClone(c) : null;
  }

  async listConfigHistory(limit: number) {
    return [...this.configs]
      .sort((a, b) => b.version - a.version)
      .slice(0, limit)
      .map(({ data: _d, ...rest }) => structuredClone(rest));
  }

  async findConfig(version: number) {
    const c = this.configs.find((x) => x.version === version);
    return c ? structuredClone(c) : null;
  }

  async putConfig(
    input: { data: ChadawaConfigData; isPlaceholder: boolean; note: string | null },
    actorId: string,
    audit: AuditBuilder<ChadawaConfigRecord>,
  ) {
    const before = this.configs.find((x) => x.isActive) ?? null;
    const beforeCopy = before ? structuredClone(before) : null;
    for (const c of this.configs) c.isActive = false;
    const row: ChadawaConfigRecord = {
      version: ++this.configSeq,
      isActive: true,
      isPlaceholder: input.isPlaceholder,
      data: structuredClone(input.data),
      createdBy: actorId,
      createdAt: this.now(),
      note: input.note,
    };
    this.configs.push(row);
    this.audit(actorId, audit(beforeCopy, structuredClone(row)));
    return structuredClone(row);
  }

  // ------------------------------------------------------------------ quotes
  async createQuote(input: NewQuote) {
    const row: QuoteRecord = { id: randomUUID(), ...structuredClone(input), createdAt: this.now() };
    this.quotes.set(row.id, row);
    return structuredClone(row);
  }

  async findQuote(id: string) {
    const q = this.quotes.get(id);
    return q ? structuredClone(q) : null;
  }

  // ------------------------------------------------------------------ transactions
  async createTransaction(input: NewTransaction): Promise<CreateTransactionResult> {
    const all = [...this.transactions.values()];
    if (all.some((t) => t.quoteId === input.quoteId)) return { ok: false, reason: 'quote_taken' };
    if (all.some((t) => t.reference === input.reference))
      return { ok: false, reason: 'reference_taken' };
    // The DB check: the transfer is always exactly the offering.
    if (input.transferPaise !== input.offeringPaise)
      throw new Error('chadawa_transactions_transfer_check');
    if (input.totalPaise !== input.offeringPaise + input.feePaise) {
      throw new Error('chadawa_transactions_amounts_check');
    }
    const now = this.now();
    const row: TransactionRecord = {
      ...structuredClone(input),
      status: 'created',
      providerPaymentId: null,
      method: null,
      failureCode: null,
      failureReason: null,
      transferStatus: 'pending',
      transferError: null,
      transferReversedPaise: 0,
      capturedAt: null,
      refundedPaise: 0,
      refundReason: null,
      refundProviderId: null,
      refundError: null,
      refundedAt: null,
      refundedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    this.transactions.set(row.id, row);
    return { ok: true, transaction: structuredClone(row) };
  }

  private find(pred: (t: TransactionRecord) => boolean) {
    const t = [...this.transactions.values()].find(pred);
    return t ? structuredClone(t) : null;
  }

  async findTransaction(id: string) {
    return this.find((t) => t.id === id);
  }
  async findOwnedTransaction(userId: string, id: string) {
    return this.find((t) => t.id === id && t.userId === userId);
  }
  async findTransactionByQuote(quoteId: string) {
    return this.find((t) => t.quoteId === quoteId);
  }
  async findTransactionByOrderId(orderId: string) {
    return this.find((t) => t.providerOrderId === orderId);
  }
  async findTransactionByPaymentId(paymentId: string) {
    return this.find((t) => t.providerPaymentId === paymentId);
  }
  async findTransactionByTransferId(transferId: string) {
    return this.find((t) => t.transferId === transferId);
  }
  async findTransactionByReference(reference: string) {
    return this.find((t) => t.reference === reference);
  }

  async listOwned(q: OwnedListQuery) {
    return [...this.transactions.values()]
      .filter((t) => t.userId === q.userId && (t.status === 'paid' || t.status === 'refunded'))
      .sort(newestFirst)
      .filter((t) => beforeCursor(t, q.after))
      .slice(0, q.limit)
      .map((t) => structuredClone(t));
  }

  async listForAdmin(q: AdminListQuery) {
    return [...this.transactions.values()]
      .filter(
        (t) => (!q.templeId || t.templeId === q.templeId) && (!q.status || t.status === q.status),
      )
      .sort(newestFirst)
      .filter((t) => beforeCursor(t, q.after))
      .slice(0, q.limit)
      .map((t) => structuredClone(t));
  }

  async markCaptured(id: string, capture: CaptureInput, outbox: OutboxDraft[]) {
    const t = this.transactions.get(id);
    if (!t) return null;
    if (t.status === 'paid' && t.providerPaymentId === capture.providerPaymentId) {
      return { transaction: structuredClone(t), changed: false };
    }
    if (t.status !== 'created' && t.status !== 'failed') return null;
    t.status = 'paid';
    t.providerPaymentId = capture.providerPaymentId;
    t.method = capture.method;
    t.capturedAt = capture.capturedAt;
    t.failureCode = null;
    t.failureReason = null;
    t.updatedAt = this.now();
    await this.outbox.enqueueOutbox(outbox);
    return { transaction: structuredClone(t), changed: true };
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
    const t = this.transactions.get(id);
    if (!t || (t.status !== 'created' && t.status !== 'failed')) return null;
    t.status = 'failed';
    t.method = f.method ?? t.method;
    t.failureCode = f.code;
    t.failureReason = f.reason;
    t.updatedAt = this.now();
    return structuredClone(t);
  }

  async applyTransfer(id: string, u: TransferUpdate) {
    const t = this.transactions.get(id);
    if (!t) return null;
    const before = JSON.stringify([t.transferId, t.transferStatus, t.transferError]);
    // A reversed transfer never goes back (a late `processed` after our own reversal).
    if (t.transferStatus !== 'reversed' || u.status === 'reversed') t.transferStatus = u.status;
    if (u.transferId && !t.transferId) t.transferId = u.transferId;
    if (u.error !== undefined) t.transferError = u.error;
    if (u.status === 'processed') t.transferError = null;
    t.updatedAt = this.now();
    const changed = before !== JSON.stringify([t.transferId, t.transferStatus, t.transferError]);
    return { transaction: structuredClone(t), changed };
  }

  async recordTransferReversed(
    id: string,
    reversedPaise: number,
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ) {
    const t = this.transactions.get(id);
    if (!t) return null;
    if (reversedPaise < 0 || reversedPaise > t.transferPaise)
      throw new Error('chadawa_transactions_reversed_check');
    const before = structuredClone(t);
    t.transferStatus = 'reversed';
    t.transferReversedPaise = reversedPaise;
    t.refundError = null;
    t.updatedAt = this.now();
    this.audit(actorId, audit(before, structuredClone(t)));
    return structuredClone(t);
  }

  async recordRefundFailure(
    id: string,
    error: string,
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ) {
    const t = this.transactions.get(id);
    if (!t) return null;
    const before = structuredClone(t);
    t.refundError = error.slice(0, 500);
    t.updatedAt = this.now();
    this.audit(actorId, audit(before, structuredClone(t)));
    return structuredClone(t);
  }

  async completeRefund(
    id: string,
    refund: { providerRefundId: string; refundedPaise: number; reason: string; at: Date },
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ) {
    const t = this.transactions.get(id);
    if (!t || t.status !== 'paid') return null;
    // Guarded like the SQL: the temple's money must be back (reversed) or never have left (failed) before the refund.
    if (t.transferStatus !== 'reversed' && t.transferStatus !== 'failed') return null;
    if (refund.refundedPaise <= 0 || refund.refundedPaise > t.totalPaise) {
      throw new Error('chadawa_transactions_refunded_check');
    }
    const before = structuredClone(t);
    t.status = 'refunded';
    t.refundedPaise = refund.refundedPaise;
    t.refundProviderId = refund.providerRefundId;
    t.refundReason = refund.reason;
    t.refundedAt = refund.at;
    t.refundedBy = actorId;
    t.refundError = null;
    t.updatedAt = this.now();
    this.audit(actorId, audit(before, structuredClone(t)));
    return structuredClone(t);
  }

  // ------------------------------------------------------------------ receipts
  async findReceipt(transactionId: string) {
    const r = this.receipts.get(transactionId);
    return r ? structuredClone(r) : null;
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.locks.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }

  async issueReceipt(
    transactionId: string,
    fiscalYear: string,
    issuedAt: Date,
    produce: (number: string) => Promise<ReceiptDraft>,
  ) {
    return this.withLock(`receipt-number:${fiscalYear}`, async () => {
      const existing = this.receipts.get(transactionId);
      if (existing) return { receipt: structuredClone(existing), created: false };
      const next = (this.counters.get(fiscalYear) ?? 0) + 1;
      const number = formatReceiptNumber(fiscalYear, next);
      // If produce throws, the counter is not bumped: numbers stay gapless.
      const draft = await produce(number);
      this.counters.set(fiscalYear, next);
      const row: ReceiptRecord = {
        id: randomUUID(),
        transactionId,
        number,
        storageKey: draft.storageKey,
        issuedAt,
        emailedAt: null,
      };
      this.receipts.set(transactionId, row);
      return { receipt: structuredClone(row), created: true };
    });
  }

  async markReceiptEmailed(transactionId: string, at: Date) {
    const r = this.receipts.get(transactionId);
    if (r && !r.emailedAt) r.emailedAt = at;
  }

  // ------------------------------------------------------------------ ops
  async listOpenTransfers(capturedBefore: Date, limit: number) {
    return [...this.transactions.values()]
      .filter(
        (t) =>
          t.status === 'paid' &&
          t.transferStatus !== 'processed' &&
          t.transferStatus !== 'reversed' &&
          t.capturedAt !== null &&
          t.capturedAt < capturedBefore,
      )
      .sort((a, b) => a.capturedAt!.getTime() - b.capturedAt!.getTime())
      .slice(0, limit)
      .map((t) => structuredClone(t));
  }

  async listPaidWithoutReceipt(from: Date, before: Date, limit: number) {
    return [...this.transactions.values()]
      .filter(
        (t) =>
          t.status === 'paid' &&
          t.capturedAt !== null &&
          t.capturedAt >= from &&
          t.capturedAt < before &&
          !this.receipts.has(t.id),
      )
      .sort((a, b) => a.capturedAt!.getTime() - b.capturedAt!.getTime())
      .slice(0, limit)
      .map((t) => structuredClone(t));
  }

  async enqueueOutbox(drafts: OutboxDraft[]) {
    await this.outbox.enqueueOutbox(drafts);
  }

  async writeAudit(actorId: string, audit: TxAudit) {
    this.audit(actorId, audit);
  }
}

import type { ChadawaStatus, TransferStatus } from '../../../db/schema/temples.js';
import type { AuditBuilder } from '../../bookings/repositories/bookings.repository.js';
import type { OutboxDraft, TxAudit } from '../../bookings/repositories/records.js';
import type { ChadawaConfigData } from '../config.js';

export const CHADAWA_REPOSITORY = Symbol('CHADAWA_REPOSITORY');
export type { AuditBuilder, OutboxDraft, TxAudit };

export interface OfferingRecord {
  id: string;
  templeId: string;
  slug: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  /** null = custom amount inside [minPaise, maxPaise]. */
  amountPaise: number | null;
  minPaise: number;
  maxPaise: number;
  isActive: boolean;
  sort: number;
  createdAt: Date;
  updatedAt: Date;
}

export type NewOffering = Omit<OfferingRecord, 'id' | 'createdAt' | 'updatedAt'>;
export type OfferingPatch = Partial<Omit<NewOffering, 'templeId'>>;

export interface ChadawaConfigRecord {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  data: ChadawaConfigData;
  createdBy: string | null;
  createdAt: Date;
  note: string | null;
}

export interface QuoteRecord {
  id: string;
  userId: string;
  templeId: string;
  offeringId: string;
  offeringPaise: number;
  feePaise: number;
  feeGstPaise: number;
  totalPaise: number;
  configVersion: number;
  sankalpNames: string | null;
  expiresAt: Date;
  createdAt: Date;
}
export type NewQuote = Omit<QuoteRecord, 'id' | 'createdAt'>;

export interface TransactionRecord {
  id: string;
  reference: string;
  quoteId: string;
  userId: string;
  templeId: string;
  offeringId: string;
  templeSlug: string;
  templeName: string;
  templeNameHi: string | null;
  templeLegalName: string;
  templeRegistrationNo: string | null;
  offeringName: string;
  offeringNameHi: string | null;
  devoteeName: string | null;
  sankalpNames: string | null;
  offeringPaise: number;
  feePaise: number;
  feeGstPaise: number;
  totalPaise: number;
  status: ChadawaStatus;
  provider: 'razorpay' | 'fake';
  providerOrderId: string;
  providerPaymentId: string | null;
  method: string | null;
  failureCode: string | null;
  failureReason: string | null;
  transferAccountId: string;
  transferId: string | null;
  transferPaise: number;
  transferStatus: TransferStatus;
  transferError: string | null;
  transferReversedPaise: number;
  capturedAt: Date | null;
  refundedPaise: number;
  refundReason: string | null;
  refundProviderId: string | null;
  refundError: string | null;
  refundedAt: Date | null;
  refundedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewTransaction = Pick<
  TransactionRecord,
  | 'reference'
  | 'quoteId'
  | 'userId'
  | 'templeId'
  | 'offeringId'
  | 'templeSlug'
  | 'templeName'
  | 'templeNameHi'
  | 'templeLegalName'
  | 'templeRegistrationNo'
  | 'offeringName'
  | 'offeringNameHi'
  | 'devoteeName'
  | 'sankalpNames'
  | 'offeringPaise'
  | 'feePaise'
  | 'feeGstPaise'
  | 'totalPaise'
  | 'provider'
  | 'providerOrderId'
  | 'transferAccountId'
  | 'transferId'
  | 'transferPaise'
> & { id: string };

export type CreateTransactionResult =
  | { ok: true; transaction: TransactionRecord }
  | { ok: false; reason: 'quote_taken' | 'reference_taken' };

export interface ReceiptRecord {
  id: string;
  transactionId: string;
  number: string;
  storageKey: string;
  issuedAt: Date;
  emailedAt: Date | null;
}

export interface CaptureInput {
  providerPaymentId: string;
  method: string | null;
  capturedAt: Date;
}

export interface TransferUpdate {
  transferId?: string | null;
  status: TransferStatus;
  error?: string | null;
}

export interface OwnedListQuery {
  userId: string;
  after?: { at: string; id: string };
  limit: number;
}

export interface AdminListQuery {
  templeId?: string;
  status?: ChadawaStatus;
  after?: { at: string; id: string };
  limit: number;
}

export interface ReceiptDraft {
  storageKey: string;
}

/**
 * Persistence for chadawa. Everything that changes money state is a guarded UPDATE (so two racing callers produce one
 * winner) and writes its outbox rows in the SAME transaction. Tests use `InMemoryChadawaRepository`.
 */
export interface ChadawaRepository {
  // ----------------------------------------------------------- offerings
  listOfferings(templeId: string, opts?: { activeOnly?: boolean }): Promise<OfferingRecord[]>;
  findOffering(id: string): Promise<OfferingRecord | null>;
  /** Null when the slug is taken for that temple. */
  createOffering(
    input: NewOffering,
    actorId: string,
    audit: AuditBuilder<OfferingRecord>,
  ): Promise<OfferingRecord | null>;
  /** Null when not found; `'slug_taken'` on a slug clash. */
  updateOffering(
    id: string,
    patch: OfferingPatch,
    actorId: string,
    audit: AuditBuilder<OfferingRecord>,
  ): Promise<OfferingRecord | 'slug_taken' | null>;
  /** `in_use` when a quote or transaction references it (deactivate instead). */
  deleteOffering(
    id: string,
    actorId: string,
    audit: AuditBuilder<OfferingRecord>,
  ): Promise<'deleted' | 'in_use' | 'not_found'>;

  // ----------------------------------------------------------- config (versioned, one active)
  getActiveConfig(): Promise<ChadawaConfigRecord | null>;
  listConfigHistory(limit: number): Promise<Omit<ChadawaConfigRecord, 'data'>[]>;
  findConfig(version: number): Promise<ChadawaConfigRecord | null>;
  /** A NEW version, activated (the previous one deactivated) in one transaction, with its audit row. */
  putConfig(
    input: { data: ChadawaConfigData; isPlaceholder: boolean; note: string | null },
    actorId: string,
    audit: AuditBuilder<ChadawaConfigRecord>,
  ): Promise<ChadawaConfigRecord>;

  // ----------------------------------------------------------- quotes
  createQuote(input: NewQuote): Promise<QuoteRecord>;
  findQuote(id: string): Promise<QuoteRecord | null>;

  // ----------------------------------------------------------- transactions
  createTransaction(input: NewTransaction): Promise<CreateTransactionResult>;
  findTransaction(id: string): Promise<TransactionRecord | null>;
  findOwnedTransaction(userId: string, id: string): Promise<TransactionRecord | null>;
  findTransactionByQuote(quoteId: string): Promise<TransactionRecord | null>;
  findTransactionByOrderId(orderId: string): Promise<TransactionRecord | null>;
  findTransactionByPaymentId(paymentId: string): Promise<TransactionRecord | null>;
  findTransactionByTransferId(transferId: string): Promise<TransactionRecord | null>;
  findTransactionByReference(reference: string): Promise<TransactionRecord | null>;
  /** The devotee's paid / refunded offerings, newest first (abandoned checkouts are not listed). */
  listOwned(query: OwnedListQuery): Promise<TransactionRecord[]>;
  listForAdmin(query: AdminListQuery): Promise<TransactionRecord[]>;

  /**
   * `created | failed -> paid` as ONE guarded update, with `outbox` written in the same transaction. `changed` is false
   * when it was already paid by this payment (a replay): nothing is written then. `null` when it cannot be captured
   * (unknown, refunded, or paid by a DIFFERENT payment).
   */
  markCaptured(
    id: string,
    capture: CaptureInput,
    outbox: OutboxDraft[],
  ): Promise<{ transaction: TransactionRecord; changed: boolean } | null>;
  /** `created | failed -> failed` (never after paid). Null when nothing changed. */
  markFailed(
    id: string,
    failure: {
      providerPaymentId: string | null;
      method: string | null;
      code: string | null;
      reason: string | null;
    },
  ): Promise<TransactionRecord | null>;
  /** Mirrors the provider's transfer. Never moves a `reversed` transfer back. `changed` is false for a replay. */
  applyTransfer(
    id: string,
    update: TransferUpdate,
  ): Promise<{ transaction: TransactionRecord; changed: boolean } | null>;

  // ----------------------------------------------------------- refund (decision 8)
  /** The transfer was reversed at the provider: record it (with its audit row). Idempotent. */
  recordTransferReversed(
    id: string,
    reversedPaise: number,
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ): Promise<TransactionRecord | null>;
  /** The refund did not complete: say why on the row (audited), nothing else changes. */
  recordRefundFailure(
    id: string,
    error: string,
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ): Promise<TransactionRecord | null>;
  /** `paid -> refunded` (guarded: only a paid row with a fully reversed or failed transfer). */
  completeRefund(
    id: string,
    refund: { providerRefundId: string; refundedPaise: number; reason: string; at: Date },
    actorId: string,
    audit: AuditBuilder<TransactionRecord>,
  ): Promise<TransactionRecord | null>;

  // ----------------------------------------------------------- receipts (gapless per fiscal year)
  findReceipt(transactionId: string): Promise<ReceiptRecord | null>;
  /**
   * ONE transaction: return the existing receipt, else take the per-FY counter (advisory lock + upsert), call
   * `produce(number)` (render + upload) and insert the row. If `produce` throws, the counter bump rolls back: no gap.
   */
  issueReceipt(
    transactionId: string,
    fiscalYear: string,
    issuedAt: Date,
    produce: (number: string) => Promise<ReceiptDraft>,
  ): Promise<{ receipt: ReceiptRecord; created: boolean }>;
  markReceiptEmailed(transactionId: string, at: Date): Promise<void>;

  // ----------------------------------------------------------- ops
  /** Paid transactions whose transfer is not settled and was captured before `capturedBefore` (oldest first). */
  listOpenTransfers(capturedBefore: Date, limit: number): Promise<TransactionRecord[]>;
  /** Paid offerings captured in [from, before) that still have no receipt (a lost `chadawa.receipt` job). */
  listPaidWithoutReceipt(from: Date, before: Date, limit: number): Promise<TransactionRecord[]>;
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
  writeAudit(actorId: string, audit: TxAudit): Promise<void>;
}

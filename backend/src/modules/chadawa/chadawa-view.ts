import type { z } from 'zod';
import type { chadawaViewSchema } from './dto/schemas.js';
import type {
  OfferingRecord,
  QuoteRecord,
  ReceiptRecord,
  TransactionRecord,
} from './repositories/chadawa.repository.js';
import { RECEIPT_URL_PREFIX } from './constants.js';

export type ChadawaView = z.infer<typeof chadawaViewSchema>;

/** What the devotee sees: no transfer, no provider ids, no refund internals. */
export function toChadawaView(t: TransactionRecord, receipt: ReceiptRecord | null): ChadawaView {
  return {
    id: t.id,
    reference: t.reference,
    status: t.status,
    temple: { id: t.templeId, slug: t.templeSlug, name: t.templeName, nameHi: t.templeNameHi },
    offering: { id: t.offeringId, name: t.offeringName, nameHi: t.offeringNameHi },
    offeringPaise: t.offeringPaise,
    feePaise: t.feePaise,
    totalPaise: t.totalPaise,
    currency: 'INR',
    sankalpNames: t.sankalpNames,
    paidAt: t.capturedAt ? t.capturedAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    receipt: {
      available: receipt !== null,
      number: receipt?.number ?? null,
      url: receipt ? `${RECEIPT_URL_PREFIX}/${t.id}/receipt` : null,
    },
  };
}

export const toQuoteView = (q: QuoteRecord) => ({
  quoteId: q.id,
  offeringPaise: q.offeringPaise,
  feePaise: q.feePaise,
  feeGstPaise: q.feeGstPaise,
  totalPaise: q.totalPaise,
  currency: 'INR' as const,
  expiresAt: q.expiresAt.toISOString(),
});

/** Public offering: only what a visitor needs to choose and pay. */
export const toPublicOffering = (o: OfferingRecord) => ({
  id: o.id,
  slug: o.slug,
  name: o.name,
  nameHi: o.nameHi,
  description: o.description,
  descriptionHi: o.descriptionHi,
  /** null = the devotee chooses an amount in [minPaise, maxPaise]. */
  amountPaise: o.amountPaise,
  minPaise: o.minPaise,
  maxPaise: o.maxPaise,
});

export const toAdminOffering = (o: OfferingRecord) => ({
  ...toPublicOffering(o),
  isActive: o.isActive,
  sort: o.sort,
  createdAt: o.createdAt.toISOString(),
  updatedAt: o.updatedAt.toISOString(),
});

/** Admin row: everything about the money trail, none of the devotee's contact details. */
export function toAdminChadawa(t: TransactionRecord, receipt: ReceiptRecord | null) {
  return {
    ...toChadawaView(t, receipt),
    userId: t.userId,
    templeId: t.templeId,
    feeGstPaise: t.feeGstPaise,
    provider: t.provider,
    providerOrderId: t.providerOrderId,
    providerPaymentId: t.providerPaymentId,
    method: t.method,
    failureCode: t.failureCode,
    transfer: {
      accountId: t.transferAccountId,
      transferId: t.transferId,
      amountPaise: t.transferPaise,
      status: t.transferStatus,
      error: t.transferError,
      reversedPaise: t.transferReversedPaise,
    },
    refund: {
      refundedPaise: t.refundedPaise,
      reason: t.refundReason,
      providerRefundId: t.refundProviderId,
      error: t.refundError,
      refundedAt: t.refundedAt ? t.refundedAt.toISOString() : null,
      refundedBy: t.refundedBy,
    },
    receiptEmailedAt: receipt?.emailedAt ? receipt.emailedAt.toISOString() : null,
  };
}
export type AdminChadawaView = ReturnType<typeof toAdminChadawa>;

import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { TransferStatus } from '../../../db/schema/temples.js';
import { MIN_GATEWAY_AMOUNT_PAISE } from '../../bookings/constants.js';
import {
  paymentAmountMismatch,
  paymentProviderError,
  paymentSignatureInvalid,
} from '../../bookings/errors.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type ProviderPayment,
} from '../../bookings/payments/payment-provider.js';
import type { TemplePaymentTransferEvent } from '../../bookings/payments/temple-order-events.js';
import {
  ROUTE_PROVIDER,
  type RouteProvider,
  type RouteTransfer,
  type RouteTransferStatus,
} from '../route/route-provider.js';

/** Who owns the order (also the prefix family of its reference: TC- chadawa, TB- temple puja). */
export type SplitOwner = 'chadawa' | 'temple_puja';

/** What an owner asks for. All amounts are integer paise. */
export interface SplitOrderInput {
  owner: SplitOwner;
  /** Sent as the order `receipt`: the owner's row id (a UUID, at most 40 characters). */
  receipt: string;
  /** The owner's human reference (`TC-XXXXXX` / `TB-XXXXXX`); also written into the order and transfer notes. */
  reference: string;
  /** What the customer pays: the Razorpay order amount. */
  totalPaise: number;
  /**
   * The ONE transfer: the temple's linked account (`acc_...`) and the amount it receives. For a chadawa this is the
   * whole offering; for a temple puja it is price minus commission. Everything above it stays with Trideva.
   */
  transfer: { accountId: string; amountPaise: number };
}

export interface SplitOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: 'INR';
  provider: 'razorpay' | 'fake';
  /** Known only if the gateway reported it with the order; otherwise `syncTransfer` finds it after capture. */
  transferId: string | null;
}

/** The part of an owner's row the split path needs. Both `chadawa_transactions` and 7b's bookings satisfy it. */
export interface SplitOrderRecord {
  id: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  totalPaise: number;
  transferAccountId: string;
  transferPaise: number;
  transferId: string | null;
  transferStatus: TransferStatus;
}

export interface SplitCapture {
  providerPaymentId: string;
  method: string | null;
  capturedAt: Date;
}

/**
 * The owner's side of the split path ("the payment row"). Implemented by the chadawa repository adapter and, in slice 7b,
 * by the temple-puja booking one. Every method must be idempotent; `markCaptured` writes the owner's follow-up outbox
 * rows in the same transaction as the status change.
 */
export interface SplitOrderStore<R extends SplitOrderRecord = SplitOrderRecord> {
  /** `created | failed -> paid`, guarded. Null when it cannot be captured (unknown, refunded, or paid by another payment). */
  markCaptured(record: R, capture: SplitCapture): Promise<{ record: R; changed: boolean } | null>;
  /** The provider captured an amount that is not the order total: record it for ops (nothing is captured locally). */
  recordAmountMismatch(record: R, observedPaise: number): Promise<void>;
  /** Mirrors the provider's transfer (id, status, error). Never moves a reversed transfer back. */
  applyTransfer(
    record: R,
    update: { transferId?: string | null; status: TransferStatus; error?: string | null },
  ): Promise<{ record: R; changed: boolean } | null>;
}

export type CaptureSource = 'verify' | 'webhook' | 'reconcile';
export type SplitCaptureOutcome<R> =
  | { outcome: 'captured' | 'already_applied'; record: R }
  /** A DIFFERENT payment already paid this order (cannot happen at Razorpay; reported, never applied). */
  | { outcome: 'conflict'; record: R };

/**
 * THE invariant of the split: the transfer is a positive whole number of paise, never more than the order, and the
 * order is at least the gateway minimum. Chadawa additionally checks transfer === offering (code AND a DB check).
 */
export function assertSplitInvariant(totalPaise: number, transferPaise: number): void {
  const ok =
    Number.isSafeInteger(totalPaise) &&
    Number.isSafeInteger(transferPaise) &&
    transferPaise > 0 &&
    transferPaise <= totalPaise &&
    totalPaise >= MIN_GATEWAY_AMOUNT_PAISE;
  if (!ok) {
    throw new RangeError(
      `invalid split: total ${totalPaise}, transfer ${transferPaise} (integer paise)`,
    );
  }
}

/** Razorpay transfer state -> ours. `partially_reversed` and `created` are still in flight: `pending`. */
export function toTransferStatus(status: RouteTransferStatus | null): TransferStatus {
  switch (status) {
    case 'processed':
      return 'processed';
    case 'failed':
      return 'failed';
    case 'reversed':
      return 'reversed';
    default:
      return 'pending';
  }
}

const describeError = (code: string | null, description: string | null): string | null =>
  code || description ? `${code ?? 'ERROR'}: ${description ?? ''}`.trim().slice(0, 300) : null;

/**
 * Slice 7a's shared split-payment path (docs/PHASE7_CONTRACT.md, decision 3). Chadawa uses it now, temple-puja bookings
 * (slice 7b) use it next. It owns everything that is the same for both:
 *
 * - `createOrder`: the Razorpay order WITH the one transfer to the temple's linked account;
 * - `verifyCheckout`: the checkout signature and the provider's own word on the payment;
 * - `finaliseCapture`: an idempotent capture (browser callback, webhook and reconciliation may arrive in any order and any
 *   number of times; one wins, the rest are no-ops) with the amount check;
 * - `syncTransfer` / `applyTransferEvent`: follows the transfer (`pending -> processed | failed | reversed`).
 *
 * What it does NOT own: the owner's row and rules (price, seats, receipts, refunds). Those live behind `SplitOrderStore`.
 */
@Injectable()
export class SplitPaymentService {
  private readonly logger = new Logger('SplitPayment');

  constructor(
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(ROUTE_PROVIDER) private readonly route: RouteProvider,
  ) {}

  /** The public checkout key and the provider name, for building the pay response. */
  get keyId(): string {
    return this.provider.keyId;
  }
  get providerName(): 'razorpay' | 'fake' {
    return this.provider.name;
  }

  async createOrder(input: SplitOrderInput): Promise<SplitOrder> {
    assertSplitInvariant(input.totalPaise, input.transfer.amountPaise);
    const order = await this.provider.createOrder({
      receipt: input.receipt,
      amountPaise: input.totalPaise,
      currency: 'INR',
      notes: { reference: input.reference, owner: input.owner },
      transfers: [
        {
          account: input.transfer.accountId,
          amountPaise: input.transfer.amountPaise,
          // Our reference rides on the transfer so a `transfer.*` webhook can be matched without a lookup by payment.
          notes: { reference: input.reference, owner: input.owner },
        },
      ],
    });
    if (order.amountPaise !== input.totalPaise) {
      throw paymentProviderError(
        'ORDER_AMOUNT_MISMATCH',
        'the gateway created the order for another amount',
      );
    }
    const t = order.transfers?.[0];
    if (
      !t ||
      order.transfers?.length !== 1 ||
      t.account !== input.transfer.accountId ||
      t.amountPaise !== input.transfer.amountPaise
    ) {
      // An order that would send money anywhere else is never handed to the customer.
      throw paymentProviderError(
        'ORDER_SPLIT_MISMATCH',
        'the gateway created the order with another split',
      );
    }
    return {
      orderId: order.orderId,
      keyId: this.provider.keyId,
      amountPaise: order.amountPaise,
      currency: 'INR',
      provider: this.provider.name,
      transferId: t.transferId,
    };
  }

  /**
   * The browser callback: signature (400 PAYMENT_SIGNATURE_INVALID), then the provider's own record of the payment, which
   * must belong to this order. Never trusts the browser for status or amount.
   */
  async verifyCheckout(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): Promise<ProviderPayment> {
    if (!this.provider.verifySignature(input)) throw paymentSignatureInvalid();
    const seen = await this.provider.fetchPayment(input.paymentId);
    if (seen.orderId !== input.orderId) {
      throw paymentProviderError('ORDER_MISMATCH', 'payment belongs to another order');
    }
    return seen;
  }

  /**
   * Idempotent capture. Amount rule: what the provider says it captured must equal the order total, otherwise nothing is
   * captured, the owner records it for ops and the caller sees 409 PAYMENT_AMOUNT_MISMATCH.
   */
  async finaliseCapture<R extends SplitOrderRecord>(
    store: SplitOrderStore<R>,
    record: R,
    observed: {
      paymentId: string;
      amountPaise: number;
      method: string | null;
      capturedAt: Date | null;
    },
    source: CaptureSource,
    now: Date,
  ): Promise<SplitCaptureOutcome<R>> {
    if (observed.amountPaise !== record.totalPaise) {
      await store.recordAmountMismatch(record, observed.amountPaise);
      throw paymentAmountMismatch();
    }
    const result = await store.markCaptured(record, {
      providerPaymentId: observed.paymentId,
      method: observed.method,
      capturedAt: observed.capturedAt ?? now,
    });
    if (!result) {
      this.logger.error(
        `capture of ${record.id} refused (${source}): another payment or a closed row`,
      );
      Sentry.captureMessage('split payment capture conflict', {
        level: 'error',
        extra: { orderRowId: record.id, source },
      });
      return { outcome: 'conflict', record };
    }
    return { outcome: result.changed ? 'captured' : 'already_applied', record: result.record };
  }

  /**
   * Looks the transfer up at the provider after capture (Razorpay creates it asynchronously) and mirrors it. Returns null
   * when the provider does not show it yet (the caller retries later). A transfer that is not exactly ours (account or
   * amount) is never applied: it is reported.
   */
  async syncTransfer<R extends SplitOrderRecord>(
    store: SplitOrderStore<R>,
    record: R,
  ): Promise<{ record: R; changed: boolean; transfer: RouteTransfer } | null> {
    if (!record.providerPaymentId) return null;
    const transfers = await this.route.fetchTransfers(record.providerPaymentId);
    const mine = transfers.find((t) => t.recipient === record.transferAccountId);
    if (!mine) return null;
    if (mine.amountPaise !== record.transferPaise) {
      this.logger.error(
        `transfer ${mine.transferId} amount differs from ${record.id}: not applied`,
      );
      Sentry.captureMessage('split transfer amount mismatch', {
        level: 'error',
        extra: { orderRowId: record.id, transferId: mine.transferId },
      });
      return null;
    }
    const applied = await store.applyTransfer(record, {
      transferId: mine.transferId,
      status: toTransferStatus(mine.status),
      error: describeError(mine.errorCode, mine.errorDescription),
    });
    return applied ? { ...applied, transfer: mine } : null;
  }

  /**
   * A `transfer.processed | failed | reversed` webhook for a row that owns the transfer. The event is signed, but the
   * amount is still compared with ours: a different amount is reported and not applied.
   */
  async applyTransferEvent<R extends SplitOrderRecord>(
    store: SplitOrderStore<R>,
    record: R,
    event: TemplePaymentTransferEvent,
  ): Promise<string | null> {
    if (event.amountPaise !== null && event.amountPaise !== record.transferPaise) {
      this.logger.error(
        `transfer event ${event.eventId} amount differs from ${record.id}: not applied`,
      );
      Sentry.captureMessage('split transfer event amount mismatch', {
        level: 'error',
        extra: { orderRowId: record.id, transferId: event.transferId },
      });
      return 'transfer_amount_mismatch';
    }
    const status: TransferStatus =
      event.event === 'processed' ? 'processed' : event.event === 'failed' ? 'failed' : 'reversed';
    const applied = await store.applyTransfer(record, {
      transferId: event.transferId,
      status,
      error: status === 'failed' ? describeError(event.errorCode, event.errorDescription) : null,
    });
    return applied?.changed ? null : 'transfer_already_applied';
  }
}

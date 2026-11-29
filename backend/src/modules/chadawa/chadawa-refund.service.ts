import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import {
  chadawaNotFound,
  chadawaNotRefundable,
  transferReversalFailed,
} from '../temples/errors.js';
import { ROUTE_PROVIDER, type RouteProvider } from '../temples/route/route-provider.js';
import { toAdminChadawa } from './chadawa-view.js';
import {
  CHADAWA_REPOSITORY,
  type AuditBuilder,
  type ChadawaRepository,
  type TransactionRecord,
} from './repositories/chadawa.repository.js';

/** Audit summary: amounts, states and ids; never a name or contact (the redactor blanks `name*` keys anyway). */
const txAudit = (t: TransactionRecord | null) =>
  t && {
    reference: t.reference,
    status: t.status,
    offeringPaise: t.offeringPaise,
    totalPaise: t.totalPaise,
    transferStatus: t.transferStatus,
    transferReversedPaise: t.transferReversedPaise,
    refundedPaise: t.refundedPaise,
    refundReason: t.refundReason,
    refundError: t.refundError,
  };

const isReversalFailure = (err: unknown): boolean =>
  err instanceof HttpException &&
  (err.getResponse() as { code?: string }).code === 'TRANSFER_REVERSAL_FAILED';

const errorText = (err: unknown): string => {
  if (err instanceof HttpException) {
    const body = err.getResponse();
    const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const details = (o['details'] ?? {}) as Record<string, unknown>;
    return [o['code'], details['providerCode'], details['providerMessage']]
      .filter((x): x is string => typeof x === 'string' && x !== '')
      .join(': ')
      .slice(0, 300);
  }
  return err instanceof Error ? err.message.slice(0, 300) : 'unknown error';
};

/**
 * The admin refund of a chadawa (decision 8; customers cannot refund). The order is the point:
 *
 *   1. REVERSE the transfer at the temple's linked account (`RouteProvider.reverseTransfer`, idempotent) and record it;
 *   2. only then REFUND the payment to the devotee (`PaymentProvider.refund`, idempotent by transaction id);
 *   3. mark the offering `refunded`.
 *
 * If step 1 fails the refund is NOT issued: the row says why (`refund_error`) and the admin sees 502
 * TRANSFER_REVERSAL_FAILED. If step 2 fails after step 1, the reversal stays recorded and a retry skips it. Amounts never
 * exceed what was captured (code, and the CHECK constraints). The whole offering and fee are refunded (no partial refunds).
 */
@Injectable()
export class ChadawaRefundService {
  private readonly logger = new Logger('ChadawaRefund');
  private readonly clock: Clock;

  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Inject(ROUTE_PROVIDER) private readonly route: RouteProvider,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private audit(m: AuditMeta, action: string): AuditBuilder<TransactionRecord> {
    return (before, after) => ({
      action,
      targetType: 'chadawa_transaction',
      targetId: (after ?? before)?.id ?? '',
      requestId: m.requestId,
      ip: m.ip,
      before: txAudit(before),
      after: txAudit(after),
    });
  }

  async refund(actor: AuthUser, id: string, reason: string, m: AuditMeta) {
    const tx = await this.repo.findTransaction(id);
    if (!tx) throw chadawaNotFound();
    if (tx.status !== 'paid' || !tx.providerPaymentId) throw chadawaNotRefundable(tx.status);
    // Never refund more than was captured: the whole payment, once.
    if (tx.totalPaise !== tx.offeringPaise + tx.feePaise) throw new Error('inconsistent amounts');

    // 1. reverse first
    let reversed = tx;
    if (tx.transferStatus !== 'reversed') {
      const result = await this.reverse(actor, tx, m);
      reversed = result;
    }
    // 2. then refund the payment
    let refundId: string;
    try {
      const r = await this.payments.refund({
        paymentId: tx.providerPaymentId,
        amountPaise: tx.totalPaise,
        idempotencyKey: `chadawa-refund:${tx.id}`,
        notes: { reference: tx.reference },
      });
      refundId = r.refundId;
    } catch (err) {
      const text = `refund_failed: ${errorText(err)}`;
      await this.repo.recordRefundFailure(
        tx.id,
        text,
        actor.id,
        this.audit(m, 'chadawa.refund.failed'),
      );
      throw err;
    }
    // 3. record it (guarded paid -> refunded; a concurrent identical request finds it done)
    const done = await this.repo.completeRefund(
      tx.id,
      { providerRefundId: refundId, refundedPaise: tx.totalPaise, reason, at: this.clock() },
      actor.id,
      this.audit(m, 'chadawa.refund'),
    );
    const final = done ?? (await this.repo.findTransaction(tx.id)) ?? reversed;
    return toAdminChadawa(final, await this.repo.findReceipt(final.id));
  }

  /** Reverses the transfer and records it. A transfer that FAILED never left Trideva's balance: nothing to reverse. */
  private async reverse(
    actor: AuthUser,
    tx: TransactionRecord,
    m: AuditMeta,
  ): Promise<TransactionRecord> {
    const fail = async (reason: string): Promise<never> => {
      await this.repo.recordRefundFailure(
        tx.id,
        `transfer_reversal_failed: ${reason}`,
        actor.id,
        this.audit(m, 'chadawa.refund.reversal_failed'),
      );
      throw transferReversalFailed(reason);
    };
    let transferId: string;
    let providerStatus: string;
    try {
      // Fresh from the provider: the local status may be stale, and the transfer id may not be known yet.
      const transfers = await this.route.fetchTransfers(tx.providerPaymentId!);
      const mine = transfers.find(
        (t) => t.recipient === tx.transferAccountId && t.amountPaise === tx.transferPaise,
      );
      if (!mine) return await fail('transfer_not_found');
      transferId = mine.transferId;
      providerStatus = mine.status;
    } catch (err) {
      if (isReversalFailure(err)) throw err;
      return fail(errorText(err));
    }
    if (providerStatus === 'failed') {
      // Money never reached the temple: nothing to take back. The refund below returns it from Trideva's balance.
      this.logger.warn(`transfer of ${tx.reference} failed at the provider: no reversal needed`);
      await this.repo.applyTransfer(tx.id, { transferId, status: 'failed' });
      return (await this.repo.findTransaction(tx.id)) ?? tx;
    }
    try {
      const r = await this.route.reverseTransfer(
        transferId,
        tx.transferPaise,
        `chadawa-reversal:${tx.id}`,
      );
      if (r.amountReversedPaise < tx.transferPaise) return await fail('not_fully_reversed');
    } catch (err) {
      if (isReversalFailure(err)) throw err;
      return fail(errorText(err));
    }
    const saved = await this.repo.recordTransferReversed(
      tx.id,
      tx.transferPaise,
      actor.id,
      this.audit(m, 'chadawa.refund.reversal'),
    );
    return saved ?? tx;
  }
}

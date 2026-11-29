import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import { ChadawaPaymentStore } from './chadawa-payment.store.js';
import {
  RECEIPT_MISSING_MINUTES,
  RECONCILE_MIN_AGE_MINUTES,
  RECONCILE_WINDOW_HOURS,
  SWEEP_WINDOW_DAYS,
  TRANSFER_DRIFT_HOURS,
} from './constants.js';
import { CHADAWA_REPOSITORY, type ChadawaRepository } from './repositories/chadawa.repository.js';

export interface ChadawaReconciliationResult {
  /** Provider payments of the window that belong to a chadawa. */
  checked: number;
  /** Captured at the provider but not `paid` locally: applied (the one safe auto-fix). */
  applied: number;
  /** Paid, transfer still not `processed` 48 h after capture: reported, never auto-fixed. */
  transferDrift: { reference: string; transferStatus: string }[];
  /** Paid without a receipt: the `chadawa.receipt` job was queued again. */
  receiptsRequeued: number;
  errors: number;
}

/**
 * The Phase 7 pass next to the hourly Phase 5 reconciliation (decision 12): chadawa payments captured at the provider but
 * not `paid` locally are APPLIED (idempotent capture, the only safe fix), transfers that are not `processed` 48 h after
 * capture are looked up again and then REPORTED, and paid offerings that never got a receipt are queued again. Everything
 * is idempotent; nothing here writes money state except through the same guarded capture as the webhook.
 */
@Injectable()
export class ChadawaReconciliationService {
  private readonly logger = new Logger('ChadawaReconciliation');
  private readonly clock: Clock;

  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly split: SplitPaymentService,
    private readonly store: ChadawaPaymentStore,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async run(): Promise<ChadawaReconciliationResult> {
    const now = this.clock();
    const result: ChadawaReconciliationResult = {
      checked: 0,
      applied: 0,
      transferDrift: [],
      receiptsRequeued: 0,
      errors: 0,
    };
    await this.captures(now, result);
    await this.transfers(now, result);
    await this.receipts(now, result);
    if (result.errors > 0 || result.transferDrift.length > 0) {
      Sentry.captureMessage('temples reconciliation found problems', {
        level: 'error',
        extra: { errors: result.errors, transferDrift: result.transferDrift },
      });
    }
    this.logger.log(
      `chadawa reconciliation: checked ${result.checked}, applied ${result.applied}, drift ${result.transferDrift.length}, receipts requeued ${result.receiptsRequeued}, errors ${result.errors}`,
    );
    return result;
  }

  private async captures(now: Date, r: ChadawaReconciliationResult): Promise<void> {
    const from = new Date(now.getTime() - RECONCILE_WINDOW_HOURS * 3_600_000);
    const to = new Date(now.getTime() - RECONCILE_MIN_AGE_MINUTES * 60_000);
    let payments;
    try {
      payments = await this.provider.listPayments({ from, to });
    } catch (err) {
      r.errors++;
      this.logger.error(
        `listing provider payments failed: ${err instanceof Error ? err.message : 'error'}`,
      );
      return;
    }
    for (const p of payments) {
      if (!p.orderId) continue;
      const tx = await this.repo.findTransactionByOrderId(p.orderId);
      if (!tx) continue;
      r.checked++;
      if (p.status !== 'captured' || (tx.status !== 'created' && tx.status !== 'failed')) continue;
      try {
        await this.split.finaliseCapture(this.store, tx, p, 'reconcile', now);
        r.applied++;
      } catch (err) {
        // An amount mismatch is already in the outbox for ops; count it, keep going.
        r.errors++;
        this.logger.error(
          `reconcile capture of ${tx.reference} failed: ${err instanceof Error ? err.message : 'error'}`,
        );
      }
    }
  }

  private async transfers(now: Date, r: ChadawaReconciliationResult): Promise<void> {
    const before = new Date(now.getTime() - TRANSFER_DRIFT_HOURS * 3_600_000);
    for (const tx of await this.repo.listOpenTransfers(before, 200)) {
      try {
        const synced = await this.split.syncTransfer(this.store, tx);
        const status = synced?.record.transferStatus ?? tx.transferStatus;
        if (status !== 'processed' && status !== 'reversed') {
          r.transferDrift.push({ reference: tx.reference, transferStatus: status });
        }
      } catch (err) {
        r.errors++;
        this.logger.error(
          `transfer sync of ${tx.reference} failed: ${err instanceof Error ? err.message : 'error'}`,
        );
        r.transferDrift.push({ reference: tx.reference, transferStatus: tx.transferStatus });
      }
    }
  }

  private async receipts(now: Date, r: ChadawaReconciliationResult): Promise<void> {
    const from = new Date(now.getTime() - SWEEP_WINDOW_DAYS * 86_400_000);
    const before = new Date(now.getTime() - RECEIPT_MISSING_MINUTES * 60_000);
    const bucket = Math.floor(now.getTime() / (RECEIPT_MISSING_MINUTES * 60_000));
    for (const tx of await this.repo.listPaidWithoutReceipt(from, before, 100)) {
      await this.repo.enqueueOutbox([
        {
          topic: OUTBOX_TOPIC.chadawaReceipt,
          payload: { transactionId: tx.id },
          dedupeKey: `chadawa-receipt-sweep:${tx.id}:${bucket}`,
        },
      ]);
      r.receiptsRequeued++;
    }
  }
}

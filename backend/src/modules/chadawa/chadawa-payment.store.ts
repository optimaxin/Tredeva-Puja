import { Inject, Injectable, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { SplitCapture, SplitOrderStore } from '../temples/split/split-payment.service.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { TRANSFER_SYNC_DELAY_SECONDS } from './constants.js';
import {
  CHADAWA_REPOSITORY,
  type ChadawaRepository,
  type TransactionRecord,
} from './repositories/chadawa.repository.js';

/**
 * The chadawa side of the split path (`SplitOrderStore`): "the payment row" is the `chadawa_transactions` row. A capture
 * changes the row and, in the SAME transaction, queues the receipt and the transfer follow-up; replays change nothing.
 */
@Injectable()
export class ChadawaPaymentStore implements SplitOrderStore<TransactionRecord> {
  private readonly clock: Clock;

  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async markCaptured(record: TransactionRecord, capture: SplitCapture) {
    const now = this.clock();
    const res = await this.repo.markCaptured(record.id, capture, [
      {
        topic: OUTBOX_TOPIC.chadawaReceipt,
        payload: { transactionId: record.id },
        dedupeKey: `chadawa-receipt:${record.id}`,
      },
      {
        topic: OUTBOX_TOPIC.chadawaTransferSync,
        payload: { transactionId: record.id },
        dedupeKey: `chadawa-transfer-sync:${record.id}`,
        availableAt: new Date(now.getTime() + TRANSFER_SYNC_DELAY_SECONDS * 1000),
      },
    ]);
    return res ? { record: res.transaction, changed: res.changed } : null;
  }

  async recordAmountMismatch(record: TransactionRecord, observedPaise: number): Promise<void> {
    // Drained to Sentry by the outbox drainer (the topic is shared with Phase 5): ops look, nothing is auto-fixed.
    await this.repo.enqueueOutbox([
      {
        topic: OUTBOX_TOPIC.amountMismatch,
        payload: {
          owner: 'chadawa',
          transactionId: record.id,
          paid: observedPaise,
          due: record.totalPaise,
        },
        dedupeKey: `amount-mismatch:chadawa:${record.id}:${observedPaise}`,
      },
    ]);
  }

  async applyTransfer(
    record: TransactionRecord,
    update: {
      transferId?: string | null;
      status: TransactionRecord['transferStatus'];
      error?: string | null;
    },
  ) {
    const res = await this.repo.applyTransfer(record.id, update);
    return res ? { record: res.transaction, changed: res.changed } : null;
  }
}

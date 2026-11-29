import { Inject, Injectable, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { SplitCapture, SplitOrderStore } from '../temples/split/split-payment.service.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { TRANSFER_SYNC_DELAY_SECONDS } from './constants.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type BookingRecord,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';

/** A booking that has its order: what the split path (`SplitOrderRecord`) needs. The customer pays the price. */
export type SplitBooking = BookingRecord & {
  providerOrderId: string;
  transferAccountId: string;
  totalPaise: number;
};

export function asSplit(b: BookingRecord): SplitBooking | null {
  return b.providerOrderId !== null && b.transferAccountId !== null
    ? {
        ...b,
        providerOrderId: b.providerOrderId,
        transferAccountId: b.transferAccountId,
        totalPaise: b.pricePaise,
      }
    : null;
}

/**
 * The temple-puja side of the split path (`SplitOrderStore`): "the payment row" is the `temple_puja_bookings` row. A capture
 * changes the row and, in the SAME transaction, queues the confirmation message and the transfer follow-up (or, when the
 * seat was lost meanwhile, the late refund); replays change nothing.
 */
@Injectable()
export class TempleBookingPaymentStore implements SplitOrderStore<SplitBooking> {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async markCaptured(record: SplitBooking, capture: SplitCapture) {
    const now = this.clock();
    const res = await this.repo.markCaptured(record.id, capture, {
      onConfirmed: [
        {
          topic: OUTBOX_TOPIC.templeBookingConfirmed,
          payload: { bookingId: record.id },
          dedupeKey: `temple-booking-confirmed:${record.id}`,
        },
        {
          topic: OUTBOX_TOPIC.templeBookingTransferSync,
          payload: { bookingId: record.id },
          dedupeKey: `temple-booking-transfer-sync:${record.id}`,
          availableAt: new Date(now.getTime() + TRANSFER_SYNC_DELAY_SECONDS * 1000),
        },
      ],
      // The hold ran out and the seat is gone: the money must go back (reversal first, then refund).
      onOrphan: [
        {
          topic: OUTBOX_TOPIC.templeBookingLateRefund,
          payload: { bookingId: record.id },
          dedupeKey: `temple-booking-late-refund:${record.id}`,
        },
      ],
    });
    const split = res ? asSplit(res.booking) : null;
    return res && split ? { record: split, changed: res.changed } : null;
  }

  async recordAmountMismatch(record: SplitBooking, observedPaise: number): Promise<void> {
    // Drained to Sentry by the outbox drainer (the topic is shared with Phase 5): ops look, nothing is auto-fixed.
    await this.repo.enqueueOutbox([
      {
        topic: OUTBOX_TOPIC.amountMismatch,
        payload: {
          owner: 'temple_puja',
          bookingId: record.id,
          paid: observedPaise,
          due: record.totalPaise,
        },
        dedupeKey: `amount-mismatch:temple_puja:${record.id}:${observedPaise}`,
      },
    ]);
  }

  async applyTransfer(
    record: SplitBooking,
    update: {
      transferId?: string | null;
      status: BookingRecord['transferStatus'];
      error?: string | null;
    },
  ) {
    const res = await this.repo.applyTransfer(record.id, update);
    const split = res ? asSplit(res.booking) : null;
    return res && split ? { record: split, changed: res.changed } : null;
  }
}

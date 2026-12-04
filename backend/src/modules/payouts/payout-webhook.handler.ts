import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  PayoutEventRegistry,
  type PayoutEventHandler,
  type PayoutWebhookEvent,
} from '../bookings/payments/payout-events.js';
import type { ProviderPayoutStatus } from './provider/payout-provider.js';
import { cleanProviderText, mapPayoutStatus } from './provider/razorpayx-payout.provider.js';
import { PayoutsService } from './payouts.service.js';

/** `payout.<x>` event name -> our status. `payout.updated` carries the status inside the entity. */
export function statusForEvent(
  event: string,
  entityStatus: string | null,
): ProviderPayoutStatus | null {
  switch (event) {
    case 'payout.queued':
    case 'payout.pending':
      return 'queued';
    case 'payout.initiated':
    case 'payout.processing':
      return 'processing';
    case 'payout.processed':
      return 'processed';
    case 'payout.failed':
    case 'payout.rejected':
      return 'failed';
    case 'payout.reversed':
      return 'reversed';
    case 'payout.updated':
      return entityStatus ? mapPayoutStatus(entityStatus) : null;
    default:
      return null;
  }
}

/**
 * Plugs `payout.*` events into the EXISTING Razorpay webhook (signature, dedupe on the event id and storage happened in the
 * Phase 5 intake). Idempotent and out-of-order safe: the repository applies a monotonic status machine, so a redelivery or a
 * stale event changes nothing.
 */
@Injectable()
export class PayoutWebhookHandler implements PayoutEventHandler, OnModuleInit {
  readonly owner = 'payouts' as const;
  private readonly logger = new Logger('PayoutWebhook');

  constructor(
    private readonly registry: PayoutEventRegistry,
    private readonly payouts: PayoutsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: PayoutWebhookEvent): Promise<{ owned: boolean; note?: string | null }> {
    const p = event.payout;
    const id = typeof p?.['id'] === 'string' ? p['id'] : null;
    const reference = typeof p?.['reference_id'] === 'string' ? p['reference_id'] : null;
    const status = statusForEvent(
      event.event,
      typeof p?.['status'] === 'string' ? p['status'] : null,
    );
    if (!status || (!id && !reference)) return { owned: true, note: 'no_payout_in_event' };
    const reason =
      typeof p?.['failure_reason'] === 'string' ? cleanProviderText(p['failure_reason']) : null;
    const r = await this.payouts.applySeen(
      {
        payoutId: id ?? '',
        status,
        amountPaise: typeof p?.['amount'] === 'number' ? p['amount'] : 0,
        utr: typeof p?.['utr'] === 'string' ? p['utr'] : null,
        failureReason: reason,
        reference,
      },
      reference ?? undefined,
    );
    if (!r.payout) {
      this.logger.warn(`payout event ${event.eventId} matches no payout`);
      return { owned: true, note: 'unknown_payout' };
    }
    return { owned: true, note: r.changed ? null : 'no_change' };
  }
}

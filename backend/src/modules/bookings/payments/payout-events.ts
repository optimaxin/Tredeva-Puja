import { Injectable, Logger } from '@nestjs/common';

/**
 * RazorpayX `payout.*` events (Phase 9b) arrive on the ONE Razorpay webhook. `PaymentWebhookProcessor` verified,
 * de-duplicated and stored the event (the Phase 5 intake) and hands the minimised entity to this registry. Same shape as
 * `SubscriptionEventRegistry`: the payouts module REGISTERS its handler at start-up, so the bookings module does not import it.
 * A handler returns `owned: true` once it dealt with the event; it must be idempotent and may throw to retry the job.
 */
export type PayoutEventOwner = 'payouts';

export interface PayoutWebhookEvent {
  kind: 'payout';
  /** Full event name, e.g. `payout.processed`. */
  event: string;
  /** The provider event id (`x-razorpay-event-id`): the dedupe key. */
  eventId: string;
  createdAt: number | null;
  /** The minimised `payload.payout.entity`. */
  payout: Record<string, string | number | boolean | null> | undefined;
}

export interface PayoutEventHandler {
  readonly owner: PayoutEventOwner;
  handle(event: PayoutWebhookEvent): Promise<{ owned: boolean; note?: string | null }>;
}

@Injectable()
export class PayoutEventRegistry {
  private readonly logger = new Logger('PayoutEvents');
  private readonly handlers: PayoutEventHandler[] = [];

  register(handler: PayoutEventHandler): void {
    if (this.handlers.some((h) => h.owner === handler.owner)) return;
    this.handlers.push(handler);
  }

  async dispatch(event: PayoutWebhookEvent): Promise<string | null> {
    for (const h of this.handlers) {
      const result = await h.handle(event);
      if (result.owned) return result.note ?? null;
    }
    this.logger.log(
      `payout event ${event.eventId} has no owner (${this.handlers.length} handlers)`,
    );
    return 'no_payout_handler';
  }
}

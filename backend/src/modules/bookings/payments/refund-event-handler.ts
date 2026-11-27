import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

export const REFUND_EVENT_HANDLERS = Symbol('REFUND_EVENT_HANDLERS');

/** What a `refund.processed` / `refund.failed` webhook tells us (amounts in paise). */
export interface RefundEvent {
  kind: 'processed' | 'failed';
  eventId: string;
  providerRefundId: string;
  providerPaymentId: string | null;
  amountPaise: number | null;
  /** The matching `refunds` row, when there is one (5c may not have stored the provider id yet). */
  refundId: string | null;
  /** False when the row was already in this state (a duplicate/replayed event). */
  changed: boolean;
}

/**
 * SLICE 5c EXTENSION POINT. The webhook processor marks the `refunds` row (processed/failed) and then calls every
 * registered handler. 5c implements this to finish the business flow: full refund -> booking `refunded`,
 * `payments.status` -> refunded/partially_refunded, customer notification, failed-refund alert. Handlers must be
 * idempotent (`changed` is false on a replay) and may throw to make the webhook job retry.
 */
export interface RefundEventHandler {
  handle(event: RefundEvent): Promise<void>;
}

/** The 5b registry: no handlers, so a refund event only updates the row and is logged. */
@Injectable()
export class RefundEventRegistry {
  private readonly logger = new Logger('RefundEvents');

  constructor(
    @Optional() @Inject(REFUND_EVENT_HANDLERS) private readonly handlers: RefundEventHandler[] = [],
  ) {}

  async dispatch(event: RefundEvent): Promise<void> {
    if (this.handlers.length === 0) {
      this.logger.log(
        `refund ${event.kind} for ${event.providerRefundId} stored; no RefundEventHandler registered yet (slice 5c)`,
      );
      return;
    }
    for (const h of this.handlers) await h.handle(event);
  }
}

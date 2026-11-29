import { Injectable, Logger } from '@nestjs/common';

/**
 * Orders that are NOT Phase 5 bookings (temple chadawa, temple puja bookings: Phase 7) still arrive on the one Razorpay
 * webhook. `PaymentWebhookProcessor` looks an order up in `payments`; when it is not there (or the event is a Route
 * `transfer.*` / `product.route.*` event) it asks this registry. Same shape as `RefundEventRegistry`, but handlers REGISTER
 * themselves (`register`), so the bookings module needs no knowledge of the temples modules (no import cycle).
 *
 * Contract for a handler: report `owned: false` for anything that is not its own, `owned: true` once it dealt with the
 * event (with an optional note for the webhook row). Handlers must be idempotent (webhooks are redelivered and replayed)
 * and may throw to make the webhook job retry. The first handler that owns an event wins.
 */
export type TempleOrderOwner = 'chadawa' | 'temple_puja' | 'temples';

/** A payment event for an order we did not create as a booking. Amounts in paise. */
export interface TemplePaymentEvent {
  kind: 'payment';
  event: 'authorized' | 'failed' | 'captured';
  eventId: string;
  orderId: string;
  paymentId: string | null;
  /** The status the (signed) event entity carries, e.g. `captured`. */
  status: string | null;
  amountPaise: number | null;
  method: string | null;
  capturedAt: Date | null;
  errorCode: string | null;
  errorDescription: string | null;
}

/** `transfer.processed | transfer.failed | transfer.reversed` (Route). */
export interface TemplePaymentTransferEvent {
  kind: 'transfer';
  event: 'processed' | 'failed' | 'reversed';
  eventId: string;
  transferId: string;
  /** The payment (or order) the transfer came from. */
  source: string | null;
  recipient: string | null;
  amountPaise: number | null;
  amountReversedPaise: number | null;
  status: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  /** Our reference (`TC-...` chadawa, `TB-...` temple puja) echoed from the transfer notes, when present. */
  reference: string | null;
}

/** `product.route.*` / `account.*`: the linked account's state may have changed. The handler re-reads it from the provider. */
export interface LinkedAccountEvent {
  kind: 'linked_account';
  event: string;
  eventId: string;
  productId: string | null;
  accountId: string | null;
}

export type TempleOrderEvent = TemplePaymentEvent | TemplePaymentTransferEvent | LinkedAccountEvent;

export interface TempleOrderEventHandler {
  readonly owner: TempleOrderOwner;
  handle(event: TempleOrderEvent): Promise<{ owned: boolean; note?: string | null }>;
  /**
   * DEV ONLY (`POST /payments/fake/capture` with the fake provider): "the customer paid" for an order this owner created for
   * `userId`. Null when the order is not this owner's (or not this user's).
   */
  fakeCapture?(
    userId: string,
    orderId: string,
  ): Promise<{ owner: TempleOrderOwner; outcome: string; reference: string } | null>;
}

@Injectable()
export class TempleOrderEventRegistry {
  private readonly logger = new Logger('TempleOrderEvents');
  private readonly handlers: TempleOrderEventHandler[] = [];

  /** Idempotent per owner (a module that is initialised twice registers once). */
  register(handler: TempleOrderEventHandler): void {
    if (this.handlers.some((h) => h.owner === handler.owner)) return;
    this.handlers.push(handler);
  }

  get owners(): TempleOrderOwner[] {
    return this.handlers.map((h) => h.owner);
  }

  /** The first owner that recognises the fake order captures it (dev only; the caller has checked the provider is the fake). */
  async fakeCapture(userId: string, orderId: string) {
    for (const h of this.handlers) {
      const r = await h.fakeCapture?.(userId, orderId);
      if (r) return r;
    }
    return null;
  }

  /**
   * Offers the event to every handler in registration order. Returns the webhook note: the handler's own note, or
   * `unknown_order` / `unknown_transfer` / `unknown_linked_account` when nobody owns it (acknowledged, not retried).
   */
  async dispatch(event: TempleOrderEvent): Promise<string | null> {
    for (const h of this.handlers) {
      const result = await h.handle(event);
      if (result.owned) return result.note ?? null;
    }
    this.logger.log(
      `${event.kind} event ${event.eventId} has no owner (${this.handlers.length} handlers)`,
    );
    return event.kind === 'transfer'
      ? 'unknown_transfer'
      : event.kind === 'linked_account'
        ? 'unknown_linked_account'
        : 'unknown_order';
  }
}

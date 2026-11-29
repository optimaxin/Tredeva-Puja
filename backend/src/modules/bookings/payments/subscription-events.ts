import { Injectable, Logger } from '@nestjs/common';

/**
 * Razorpay Subscriptions events (`subscription.authenticated | activated | charged | pending | halted | cancelled |
 * completed | paused | resumed | updated`, Phase 8c) still arrive on the ONE Razorpay webhook. `PaymentWebhookProcessor`
 * verified, de-duplicated and stored the event (the Phase 5 intake); it hands the minimised entities to this registry.
 * Same shape as `TempleOrderEventRegistry`: the subscriptions module REGISTERS its handler at start-up, so the bookings
 * module needs no knowledge of it (no import cycle).
 *
 * Contract for a handler: `owned: false` for anything that is not its own; `owned: true` once it dealt with the event (with an
 * optional note for the webhook row). Handlers must be idempotent (webhooks are redelivered and arrive out of order) and may
 * throw to make the webhook job retry.
 */
export type SubscriptionEventOwner = 'subscriptions';

type Entity = Record<string, string | number | boolean | null>;

export interface SubscriptionWebhookEvent {
  kind: 'subscription';
  /** The full event name, e.g. `subscription.charged`. */
  event: string;
  /** The provider event id (`x-razorpay-event-id`): the dedupe key. */
  eventId: string;
  /** The provider's own event time (Unix seconds), when the envelope carried it: orders out-of-order events. */
  createdAt: number | null;
  /** The minimised `payload.subscription.entity`. */
  subscription: Entity | undefined;
  /** The minimised `payload.payment.entity`, present only when a payment attempt preceded the event. */
  payment: Entity | undefined;
}

export interface SubscriptionEventHandler {
  readonly owner: SubscriptionEventOwner;
  handle(event: SubscriptionWebhookEvent): Promise<{ owned: boolean; note?: string | null }>;
}

@Injectable()
export class SubscriptionEventRegistry {
  private readonly logger = new Logger('SubscriptionEvents');
  private readonly handlers: SubscriptionEventHandler[] = [];

  /** Idempotent per owner (a module that is initialised twice registers once). */
  register(handler: SubscriptionEventHandler): void {
    if (this.handlers.some((h) => h.owner === handler.owner)) return;
    this.handlers.push(handler);
  }

  get owners(): SubscriptionEventOwner[] {
    return this.handlers.map((h) => h.owner);
  }

  /**
   * Offers the event to every handler in registration order. Returns the webhook note: the handler's own note, or
   * `no_subscription_handler` when nobody is registered (acknowledged, not retried: the reconcile job catches up).
   */
  async dispatch(event: SubscriptionWebhookEvent): Promise<string | null> {
    for (const h of this.handlers) {
      const result = await h.handle(event);
      if (result.owned) return result.note ?? null;
    }
    this.logger.log(
      `subscription event ${event.eventId} has no owner (${this.handlers.length} handlers)`,
    );
    return 'no_subscription_handler';
  }
}

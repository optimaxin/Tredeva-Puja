import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  SubscriptionEventRegistry,
  type SubscriptionEventHandler,
  type SubscriptionWebhookEvent,
} from '../bookings/payments/subscription-events.js';
import { SubscriptionSyncService } from './subscription-sync.service.js';

/**
 * Webhook owner of `subscription.*` events (a `SubscriptionEventHandler`, registered at start-up). The Phase 5 webhook
 * endpoint stays the only endpoint: it verified the HMAC, de-duplicated and stored the event; this owner applies it.
 *
 * | event                                     | effect                                                                       |
 * |-------------------------------------------|------------------------------------------------------------------------------|
 * | authenticated | activated | pending | ...  | the subscription entity of the event is applied (order-tolerant)             |
 * | activated | charged | completed (+payment) | the captured payment becomes ONE charge row + a receipt e-mail (idempotent)   |
 * | updated | resumed | paused                  | state refresh only                                                           |
 */
@Injectable()
export class SubscriptionsEventHandler implements SubscriptionEventHandler, OnModuleInit {
  readonly owner = 'subscriptions' as const;

  constructor(
    private readonly registry: SubscriptionEventRegistry,
    private readonly sync: SubscriptionSyncService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  handle(event: SubscriptionWebhookEvent) {
    return this.sync.handle(event);
  }
}

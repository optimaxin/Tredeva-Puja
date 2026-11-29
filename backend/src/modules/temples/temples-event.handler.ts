import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  TempleOrderEventRegistry,
  type TempleOrderEvent,
  type TempleOrderEventHandler,
} from '../bookings/payments/temple-order-events.js';
import { TempleLinkedAccountService } from './temple-linked-account.service.js';

/** Webhook owner of the Route linked-account events (`product.route.*`, `account.*`). Registers itself at start-up. */
@Injectable()
export class TemplesEventHandler implements TempleOrderEventHandler, OnModuleInit {
  readonly owner = 'temples' as const;

  constructor(
    private readonly registry: TempleOrderEventRegistry,
    private readonly linked: TempleLinkedAccountService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: TempleOrderEvent) {
    if (event.kind !== 'linked_account') return { owned: false };
    const owned = await this.linked.onProviderEvent(event);
    return { owned, note: owned ? null : 'unknown_linked_account' };
  }
}

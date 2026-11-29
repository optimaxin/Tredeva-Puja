import { Inject, Injectable, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { EntitlementService } from '../library/entitlement.js';
import {
  SUBSCRIPTIONS_REPOSITORY,
  type SubscriptionsRepository,
} from './repositories/subscriptions.repository.js';
import { evaluateEntitlement, type Entitlement } from './subscription-state.js';

/** Enough to cover every subscription a user could plausibly have (one open at a time, the rest history). */
const SUBSCRIPTION_LOOKBACK = 20;

/**
 * The real `ENTITLEMENT_SERVICE` (slice 8b depends on the interface only). `hasPremium` is decision 11 evaluated on the
 * stored state: an `active` subscription, a cancelled / halted one inside its paid period, or an unexpired, un-revoked admin
 * grant. It never calls the gateway (state moves from webhooks and the reconcile job), so it is cheap enough to run on every
 * playback request: two indexed reads.
 */
@Injectable()
export class PremiumEntitlementService implements EntitlementService {
  private readonly clock: Clock;

  constructor(
    @Inject(SUBSCRIPTIONS_REPOSITORY) private readonly repo: SubscriptionsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async entitlement(userId: string): Promise<Entitlement> {
    const now = this.clock();
    const [subs, grants] = await Promise.all([
      this.repo.listForUser(userId, SUBSCRIPTION_LOOKBACK),
      this.repo.listActiveGrants(userId, now),
    ]);
    return evaluateEntitlement(subs, grants, now);
  }

  async hasPremium(userId: string): Promise<boolean> {
    return (await this.entitlement(userId)).premium;
  }
}

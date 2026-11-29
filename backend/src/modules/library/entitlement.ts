/**
 * Premium entitlement, as the library (slice 8b) sees it: an interface and a token only. The real implementation is owned by
 * slice 8c (`modules/subscriptions`, exported through `SubscriptionsModule`); 8b ships a Noop one for tests
 * (docs/PHASE8_CONTRACT.md decisions 9 and 11).
 */
export const ENTITLEMENT_SERVICE = Symbol('ENTITLEMENT_SERVICE');

export interface EntitlementService {
  /**
   * True when the user has a subscription in `active`, or in `cancelled`/`halted` with `current_period_end > now`, or an
   * unexpired admin-granted complimentary entitlement.
   */
  hasPremium(userId: string): Promise<boolean>;
}

/**
 * Stand-in used when no real EntitlementService is provided (tests, and a deploy without slice 8c's module): nobody has
 * premium, so premium videos answer 402 PREMIUM_REQUIRED and free ones are unaffected.
 */
export class NoopEntitlementService implements EntitlementService {
  hasPremium(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

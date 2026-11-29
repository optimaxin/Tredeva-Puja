import type {
  SubscriptionPeriod,
  SubscriptionProviderName,
  SubscriptionStatus,
} from '../../../db/schema/subscriptions.js';
import { subscriptionsNotConfigured } from '../errors.js';

export const SUBSCRIPTION_PROVIDER = Symbol('SUBSCRIPTION_PROVIDER');

/** A plan as the gateway reports it. */
export interface ProviderPlan {
  planId: string;
  period: SubscriptionPeriod | null;
  /** Billing interval (1 = every month / every year). */
  interval: number;
  amountPaise: number;
  currency: string;
}

/**
 * A subscription as the gateway reports it (a fetch, a create/cancel response or the `subscription` entity of a webhook).
 * Times are Dates (Razorpay sends Unix seconds). `status` is null when the gateway sent a status we do not know: the
 * state machine then leaves the stored status alone.
 */
export interface ProviderSubscription {
  subscriptionId: string;
  planId: string | null;
  status: SubscriptionStatus | null;
  rawStatus: string;
  currentStart: Date | null;
  currentEnd: Date | null;
  chargeAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
  endedAt: Date | null;
  expireBy: Date | null;
  totalCount: number | null;
  paidCount: number | null;
  remainingCount: number | null;
  /** A change (such as cancel at cycle end) is pending at the gateway. UNVERIFIED as a cancel-at-cycle-end signal. */
  hasScheduledChanges: boolean;
}

/** The payment of a `subscription.charged` event (the signed event's own payment entity). */
export interface ProviderSubscriptionPayment {
  paymentId: string;
  amountPaise: number;
  currency: string;
  method: string | null;
  paidAt: Date | null;
}

/**
 * Recurring billing behind one interface, SEPARATE from `PaymentProvider` (orders) and `RouteProvider` (split). Razorpay
 * Subscriptions today; amounts are integer paise. Implementations: `RazorpaySubscriptionProvider` (plain fetch) and
 * `FakeSubscriptionProvider` (dev/test only).
 */
export interface SubscriptionProvider {
  readonly name: SubscriptionProviderName;
  /** The public key the browser checkout needs (the same key id as the payment gateway). */
  readonly keyId: string;
  /** Plans are immutable at the gateway: this only ever CREATES. */
  createPlan(input: {
    code: string;
    name: string;
    period: SubscriptionPeriod;
    amountPaise: number;
    currency: 'INR';
  }): Promise<ProviderPlan>;
  fetchPlan(planId: string): Promise<ProviderPlan>;
  createSubscription(input: {
    planId: string;
    totalCount: number;
    customerNotify: boolean;
    /** Last moment the customer may complete the authorisation payment. */
    expireBy?: Date;
    notes?: Record<string, string>;
  }): Promise<ProviderSubscription>;
  fetchSubscription(subscriptionId: string): Promise<ProviderSubscription>;
  /** `atCycleEnd: true` keeps the paid cycle running and cancels when it ends; false cancels now. */
  cancelSubscription(
    subscriptionId: string,
    opts: { atCycleEnd: boolean },
  ): Promise<ProviderSubscription>;
  /**
   * Checkout callback signature for a SUBSCRIPTION: HMAC-SHA256 hex of `paymentId|subscriptionId` (note: payment first, the
   * opposite order to orders) keyed with the API key secret, compared in constant time. `subscriptionId` must come from OUR
   * records, never from the browser.
   */
  verifyCheckoutSignature(input: {
    paymentId: string;
    subscriptionId: string;
    signature: string;
  }): boolean;
}

/** Statuses we know. Anything else maps to null (the stored status is kept). */
export function mapProviderStatus(raw: string | null | undefined): SubscriptionStatus | null {
  switch (raw) {
    case 'created':
    case 'authenticated':
    case 'active':
    case 'pending':
    case 'halted':
    case 'paused':
    case 'cancelled':
    case 'completed':
    case 'expired':
      return raw;
    default:
      return null;
  }
}

/** Used when Razorpay is selected but its keys are missing (dev). Staging/prod validation refuses to boot that way. */
export class NotConfiguredSubscriptionProvider implements SubscriptionProvider {
  readonly name = 'razorpay' as const;
  readonly keyId = '';
  createPlan(): Promise<never> {
    return Promise.reject(subscriptionsNotConfigured());
  }
  fetchPlan(): Promise<never> {
    return Promise.reject(subscriptionsNotConfigured());
  }
  createSubscription(): Promise<never> {
    return Promise.reject(subscriptionsNotConfigured());
  }
  fetchSubscription(): Promise<never> {
    return Promise.reject(subscriptionsNotConfigured());
  }
  cancelSubscription(): Promise<never> {
    return Promise.reject(subscriptionsNotConfigured());
  }
  verifyCheckoutSignature(): boolean {
    throw subscriptionsNotConfigured();
  }
}

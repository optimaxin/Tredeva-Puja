/* eslint-disable @typescript-eslint/require-await -- in-process fake: async only to satisfy the SubscriptionProvider interface */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SubscriptionPeriod } from '../../../db/schema/subscriptions.js';
import { FAKE_PROVIDER_KEY_ID } from '../../bookings/constants.js';
import { subscriptionProviderError } from '../errors.js';
import {
  type ProviderPlan,
  type ProviderSubscription,
  type ProviderSubscriptionPayment,
  type SubscriptionProvider,
} from './subscription-provider.js';

const SECRET = 'fake-subscription-secret-never-used-outside-dev';
const hmac = (data: string) => createHmac('sha256', SECRET).update(data).digest('hex');
const equal = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const id = (prefix: string) => `${prefix}_fake_${randomBytes(7).toString('hex')}`;
const DAY = 86_400_000;

interface FakeSubscription {
  id: string;
  planId: string;
  status: string;
  totalCount: number;
  paidCount: number;
  currentStart: Date | null;
  currentEnd: Date | null;
  chargeAt: Date | null;
  endedAt: Date | null;
  expireBy: Date | null;
  hasScheduledChanges: boolean;
  notes: Record<string, string>;
}

/**
 * An in-process Razorpay Subscriptions with NO money behind it, for development and tests (never reachable in staging/prod:
 * the factory only builds it next to the fake payment gateway). The `simulate*` methods play the customer and the billing
 * engine; each returns what Razorpay would put in the webhook (`webhookEntity`) so a test can follow one subscription from
 * checkout to renewal to cancellation through the real webhook path.
 */
export class FakeSubscriptionProvider implements SubscriptionProvider {
  readonly name = 'fake' as const;
  readonly keyId = FAKE_PROVIDER_KEY_ID;
  /** "Now" for billing times. Tests on a fake clock point this at it. */
  clock: () => Date = () => new Date();
  readonly plans = new Map<string, ProviderPlan & { code: string }>();
  readonly subscriptions = new Map<string, FakeSubscription>();
  /** Every create request as received (what would have been sent to the gateway). */
  readonly createRequests: {
    planId: string;
    totalCount: number;
    customerNotify: boolean;
    expireBy: Date | null;
    notes: Record<string, string>;
  }[] = [];
  readonly cancelRequests: { subscriptionId: string; atCycleEnd: boolean }[] = [];
  /** Calls in order, for assertions. */
  readonly calls: string[] = [];
  /** Reject the next create / cancel with a provider error (to prove nothing is stored on a failure). */
  failNext:
    'createPlan' | 'createSubscription' | 'cancelSubscription' | 'fetchSubscription' | null = null;

  private maybeFail(call: NonNullable<FakeSubscriptionProvider['failNext']>): void {
    if (this.failNext === call) {
      this.failNext = null;
      throw subscriptionProviderError('SERVER_ERROR', 'simulated gateway failure');
    }
  }

  async createPlan(input: {
    code: string;
    name: string;
    period: SubscriptionPeriod;
    amountPaise: number;
    currency: 'INR';
  }): Promise<ProviderPlan> {
    this.calls.push('createPlan');
    this.maybeFail('createPlan');
    const plan = {
      planId: id('plan'),
      code: input.code,
      period: input.period,
      interval: 1,
      amountPaise: input.amountPaise,
      currency: input.currency,
    };
    this.plans.set(plan.planId, plan);
    return { ...plan };
  }

  async fetchPlan(planId: string): Promise<ProviderPlan> {
    this.calls.push('fetchPlan');
    const p = this.plans.get(planId);
    if (!p) throw subscriptionProviderError('BAD_REQUEST_ERROR', 'unknown plan');
    return { ...p };
  }

  async createSubscription(input: {
    planId: string;
    totalCount: number;
    customerNotify: boolean;
    expireBy?: Date;
    notes?: Record<string, string>;
  }): Promise<ProviderSubscription> {
    this.calls.push('createSubscription');
    this.maybeFail('createSubscription');
    if (!this.plans.has(input.planId)) {
      throw subscriptionProviderError('BAD_REQUEST_ERROR', 'unknown plan');
    }
    this.createRequests.push({
      planId: input.planId,
      totalCount: input.totalCount,
      customerNotify: input.customerNotify,
      expireBy: input.expireBy ?? null,
      notes: { ...input.notes },
    });
    const sub: FakeSubscription = {
      id: id('sub'),
      planId: input.planId,
      status: 'created',
      totalCount: input.totalCount,
      paidCount: 0,
      currentStart: null,
      currentEnd: null,
      chargeAt: null,
      endedAt: null,
      expireBy: input.expireBy ?? null,
      hasScheduledChanges: false,
      notes: { ...input.notes },
    };
    this.subscriptions.set(sub.id, sub);
    return this.snapshot(sub);
  }

  async fetchSubscription(subscriptionId: string): Promise<ProviderSubscription> {
    this.calls.push('fetchSubscription');
    this.maybeFail('fetchSubscription');
    return this.snapshot(this.sub(subscriptionId));
  }

  async cancelSubscription(
    subscriptionId: string,
    opts: { atCycleEnd: boolean },
  ): Promise<ProviderSubscription> {
    this.calls.push('cancelSubscription');
    this.maybeFail('cancelSubscription');
    this.cancelRequests.push({ subscriptionId, atCycleEnd: opts.atCycleEnd });
    const s = this.sub(subscriptionId);
    if (['cancelled', 'expired', 'completed'].includes(s.status)) {
      throw subscriptionProviderError('BAD_REQUEST_ERROR', `not cancellable in ${s.status} status`);
    }
    if (opts.atCycleEnd) {
      // Like the docs: no billing cycle running (created / authenticated) or the final cycle => `true` is refused.
      if (s.status === 'created' || s.status === 'authenticated' || s.paidCount >= s.totalCount) {
        throw subscriptionProviderError(
          'BAD_REQUEST_ERROR',
          'cancel at cycle end is not possible now',
        );
      }
      s.hasScheduledChanges = true;
    } else {
      s.status = 'cancelled';
      s.endedAt = this.clock();
      s.hasScheduledChanges = false;
    }
    return this.snapshot(s);
  }

  verifyCheckoutSignature(input: { paymentId: string; subscriptionId: string; signature: string }) {
    return equal(hmac(`${input.paymentId}|${input.subscriptionId}`), input.signature);
  }

  // ------------------------------------------------------------------ the customer and the billing engine
  /** The customer completes checkout: the first charge is captured and the subscription is active. */
  simulateFirstCharge(subscriptionId: string): {
    subscription: ProviderSubscription;
    payment: ProviderSubscriptionPayment;
    signature: string;
  } {
    const s = this.sub(subscriptionId);
    if (s.status !== 'created' && s.status !== 'authenticated') {
      throw new Error(`fake: cannot take a first charge in ${s.status}`);
    }
    const { payment } = this.charge(s);
    return {
      subscription: this.snapshot(s),
      payment,
      signature: hmac(`${payment.paymentId}|${s.id}`),
    };
  }

  /** The next billing cycle is charged (active, pending or halted: a successful charge brings it back to active). */
  simulateRenewal(subscriptionId: string): {
    subscription: ProviderSubscription;
    payment: ProviderSubscriptionPayment;
  } {
    const s = this.sub(subscriptionId);
    const { payment } = this.charge(s);
    return { subscription: this.snapshot(s), payment };
  }

  /** A cycle-end cancel takes effect, or a cycle ran out with nothing left to bill. */
  simulateCycleEnd(subscriptionId: string): ProviderSubscription {
    const s = this.sub(subscriptionId);
    if (s.hasScheduledChanges) {
      s.status = 'cancelled';
      s.endedAt = this.clock();
      s.hasScheduledChanges = false;
    } else if (s.paidCount >= s.totalCount) {
      s.status = 'completed';
      s.endedAt = this.clock();
    }
    return this.snapshot(s);
  }

  /** `pending` (a charge failed, retrying) or `halted` (retries exhausted) or `paused`. */
  simulateStatus(
    subscriptionId: string,
    status: 'pending' | 'halted' | 'paused' | 'authenticated' | 'expired',
  ): ProviderSubscription {
    const s = this.sub(subscriptionId);
    s.status = status;
    return this.snapshot(s);
  }

  /** Razorpay-shaped `subscription` entity (Unix seconds), as it appears in a webhook payload. */
  webhookEntity(subscriptionId: string): Record<string, unknown> {
    const s = this.sub(subscriptionId);
    const unix = (d: Date | null) => (d ? Math.floor(d.getTime() / 1000) : null);
    return {
      id: s.id,
      entity: 'subscription',
      plan_id: s.planId,
      status: s.status,
      current_start: unix(s.currentStart),
      current_end: unix(s.currentEnd),
      charge_at: unix(s.chargeAt),
      ended_at: unix(s.endedAt),
      expire_by: unix(s.expireBy),
      total_count: s.totalCount,
      paid_count: s.paidCount,
      remaining_count: s.totalCount - s.paidCount,
      has_scheduled_changes: s.hasScheduledChanges,
      notes: { ...s.notes },
    };
  }

  /** Razorpay-shaped `payment` entity of a `subscription.charged` event. */
  paymentEntity(payment: ProviderSubscriptionPayment): Record<string, unknown> {
    return {
      id: payment.paymentId,
      entity: 'payment',
      amount: payment.amountPaise,
      currency: payment.currency,
      status: 'captured',
      captured: true,
      method: payment.method,
      created_at: payment.paidAt ? Math.floor(payment.paidAt.getTime() / 1000) : null,
    };
  }

  // ------------------------------------------------------------------ internals
  private sub(subscriptionId: string): FakeSubscription {
    const s = this.subscriptions.get(subscriptionId);
    if (!s) throw subscriptionProviderError('BAD_REQUEST_ERROR', 'unknown subscription');
    return s;
  }

  private charge(s: FakeSubscription): { payment: ProviderSubscriptionPayment } {
    const plan = this.plans.get(s.planId)!;
    const now = this.clock();
    const cycleMs = (plan.period === 'yearly' ? 365 : 30) * DAY;
    // The new cycle starts where the last one ended (or now for the first charge).
    const start = s.currentEnd && s.currentEnd > now ? s.currentEnd : now;
    s.currentStart = start;
    s.currentEnd = new Date(start.getTime() + cycleMs);
    s.chargeAt = s.currentEnd;
    s.paidCount += 1;
    s.status = 'active';
    return {
      payment: {
        paymentId: id('pay'),
        amountPaise: plan.amountPaise,
        currency: plan.currency,
        method: 'upi',
        paidAt: now,
      },
    };
  }

  private snapshot(s: FakeSubscription): ProviderSubscription {
    const known = [
      'created',
      'authenticated',
      'active',
      'pending',
      'halted',
      'paused',
      'cancelled',
      'completed',
      'expired',
    ];
    return {
      subscriptionId: s.id,
      planId: s.planId,
      status: known.includes(s.status) ? (s.status as ProviderSubscription['status']) : null,
      rawStatus: s.status,
      currentStart: s.currentStart,
      currentEnd: s.currentEnd,
      chargeAt: s.chargeAt,
      startAt: s.currentStart,
      endAt: null,
      endedAt: s.endedAt,
      expireBy: s.expireBy,
      totalCount: s.totalCount,
      paidCount: s.paidCount,
      remainingCount: s.totalCount - s.paidCount,
      hasScheduledChanges: s.hasScheduledChanges,
    };
  }
}

import { Logger } from '@nestjs/common';
import type { Env } from '../../../config/env.schema.js';
import { resolvePaymentsProvider } from '../../bookings/payments/create-payment-provider.js';
import { FakeSubscriptionProvider } from './fake-subscription.provider.js';
import { RazorpaySubscriptionProvider } from './razorpay-subscription.provider.js';
import {
  NotConfiguredSubscriptionProvider,
  type SubscriptionProvider,
} from './subscription-provider.js';

/**
 * Chosen like PAYMENT_PROVIDER and ROUTE_PROVIDER: fake only next to the fake gateway (APP_ENV=dev; env validation and the
 * payment factory already refuse it elsewhere); Razorpay needs the key pair (the same keys as payments), else every call
 * answers 503 SUBSCRIPTIONS_NOT_CONFIGURED. Subscription webhooks use the existing webhook secret (see the README).
 */
export function createSubscriptionProvider(env: Env): SubscriptionProvider {
  if (resolvePaymentsProvider(env) === 'fake') {
    if (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production') {
      throw new Error('the fake subscription provider is only allowed with APP_ENV=dev');
    }
    return new FakeSubscriptionProvider();
  }
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    new Logger('Subscriptions').warn(
      'Razorpay is selected but RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set: subscription calls answer 503 SUBSCRIPTIONS_NOT_CONFIGURED',
    );
    return new NotConfiguredSubscriptionProvider();
  }
  return new RazorpaySubscriptionProvider({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
  });
}

import { Logger } from '@nestjs/common';
import type { Env } from '../../../config/env.schema.js';
import { FakePaymentProvider } from '../../bookings/payments/fake-payment.provider.js';
import type { PaymentProvider } from '../../bookings/payments/payment-provider.js';
import { resolvePaymentsProvider } from '../../bookings/payments/create-payment-provider.js';
import { FakeRouteProvider } from './fake-route.provider.js';
import { RazorpayRouteProvider } from './razorpay-route.provider.js';
import { NotConfiguredRouteProvider, type RouteProvider } from './route-provider.js';

/**
 * Chosen like PAYMENT_PROVIDER: fake only next to the fake gateway (APP_ENV=dev, env validation and the payment factory
 * already refuse it elsewhere); Razorpay needs the key pair (the same keys as payments), else every Route call answers
 * 503 ROUTE_NOT_CONFIGURED. Cashfree Easy Split is the documented fallback and is not built.
 */
export function createRouteProvider(env: Env, payments: PaymentProvider): RouteProvider {
  if (resolvePaymentsProvider(env) === 'fake') {
    if (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production') {
      throw new Error('the fake Route provider is only allowed with APP_ENV=dev');
    }
    if (payments instanceof FakePaymentProvider) return new FakeRouteProvider(payments);
    throw new Error('the fake Route provider needs the fake payment provider');
  }
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    new Logger('Route').warn(
      'Razorpay is selected but RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set: Route calls answer 503 ROUTE_NOT_CONFIGURED',
    );
    return new NotConfiguredRouteProvider();
  }
  return new RazorpayRouteProvider({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
  });
}

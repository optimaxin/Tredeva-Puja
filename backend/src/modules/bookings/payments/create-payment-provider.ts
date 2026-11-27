import { Logger } from '@nestjs/common';
import type { Env } from '../../../config/env.schema.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { NotConfiguredPaymentProvider, type PaymentProvider } from './payment-provider.js';
import { RazorpayProvider } from './razorpay.provider.js';

/** Which gateway this process uses: an explicit PAYMENTS_PROVIDER, else Razorpay when keyed, else fake in dev. */
export function resolvePaymentsProvider(env: Env): 'razorpay' | 'fake' {
  if (env.PAYMENTS_PROVIDER) return env.PAYMENTS_PROVIDER;
  if (env.RAZORPAY_KEY_ID || env.APP_ENV !== 'dev') return 'razorpay';
  return 'fake';
}

/**
 * Builds the provider. The fake one is IMPOSSIBLE outside APP_ENV=dev (env validation already refuses the setting;
 * this is the second lock). Razorpay needs all three keys, otherwise 503 PAYMENTS_NOT_CONFIGURED.
 */
export function createPaymentProvider(env: Env): PaymentProvider {
  const which = resolvePaymentsProvider(env);
  if (which === 'fake') {
    if (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production') {
      throw new Error('the fake payment provider is only allowed with APP_ENV=dev');
    }
    new Logger('Payments').warn('Using the FAKE payment provider: no real money moves (dev only)');
    return new FakePaymentProvider();
  }
  const missing = (
    ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'] as const
  ).filter((k) => !env[k]);
  if (missing.length > 0) {
    // Names only, never values. Staging/prod validation already refuses to boot like this.
    new Logger('Payments').warn(
      `Razorpay is selected but ${missing.join(', ')} not set: payments answer 503 PAYMENTS_NOT_CONFIGURED`,
    );
    return new NotConfiguredPaymentProvider();
  }
  return new RazorpayProvider({
    keyId: env.RAZORPAY_KEY_ID!,
    keySecret: env.RAZORPAY_KEY_SECRET!,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET!,
  });
}

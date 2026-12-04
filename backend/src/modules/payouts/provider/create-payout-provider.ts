import { Logger } from '@nestjs/common';
import type { Env } from '../../../config/env.schema.js';
import { FakePayoutProvider } from './fake-payout.provider.js';
import { NotConfiguredPayoutProvider, type PayoutProvider } from './payout-provider.js';
import { RazorpayXPayoutProvider } from './razorpayx-payout.provider.js';

/** PAYOUTS_PROVIDER, else razorpay outside dev, else fake in dev. */
export function resolvePayoutsProvider(env: Env): 'razorpay' | 'fake' {
  if (env.PAYOUTS_PROVIDER) return env.PAYOUTS_PROVIDER;
  return env.APP_ENV === 'dev' ? 'fake' : 'razorpay';
}

/** The fake one is impossible outside APP_ENV=dev (env validation refuses it; this is the second lock). */
export function createPayoutProvider(env: Env): PayoutProvider {
  if (resolvePayoutsProvider(env) === 'fake') {
    if (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production') {
      throw new Error('the fake payout provider is only allowed with APP_ENV=dev');
    }
    return new FakePayoutProvider();
  }
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAYX_ACCOUNT_NUMBER) {
    new Logger('Payouts').warn(
      'Razorpay payouts are selected but RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET / RAZORPAYX_ACCOUNT_NUMBER are not all set: payout calls answer 503 PAYOUTS_NOT_CONFIGURED',
    );
    return new NotConfiguredPayoutProvider();
  }
  return new RazorpayXPayoutProvider({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    accountNumber: env.RAZORPAYX_ACCOUNT_NUMBER,
  });
}

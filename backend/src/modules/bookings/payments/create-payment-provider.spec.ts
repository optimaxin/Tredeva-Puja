import { validateEnv } from '../../../config/env.js';
import { createPaymentProvider, resolvePaymentsProvider } from './create-payment-provider.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { NotConfiguredPaymentProvider } from './payment-provider.js';
import { RazorpayProvider } from './razorpay.provider.js';

describe('payment provider selection', () => {
  it('uses the fake provider in a bare dev environment', () => {
    const env = validateEnv({});
    expect(resolvePaymentsProvider(env)).toBe('fake');
    expect(createPaymentProvider(env)).toBeInstanceOf(FakePaymentProvider);
  });

  it('uses razorpay as soon as a key is configured, or when asked', () => {
    expect(resolvePaymentsProvider(validateEnv({ RAZORPAY_KEY_ID: 'rzp_test_x' }))).toBe(
      'razorpay',
    );
    const env = validateEnv({ PAYMENTS_PROVIDER: 'razorpay' });
    expect(createPaymentProvider(env)).toBeInstanceOf(NotConfiguredPaymentProvider);
  });

  it('builds the Razorpay provider only when all three keys exist', () => {
    const keys = {
      RAZORPAY_KEY_ID: 'rzp_test_abc',
      RAZORPAY_KEY_SECRET: 's'.repeat(20),
      RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(20),
    };
    expect(createPaymentProvider(validateEnv(keys))).toBeInstanceOf(RazorpayProvider);
    for (const drop of Object.keys(keys)) {
      const partial = { ...keys, PAYMENTS_PROVIDER: 'razorpay' } as Record<string, string>;
      delete partial[drop];
      expect(createPaymentProvider(validateEnv(partial))).toBeInstanceOf(
        NotConfiguredPaymentProvider,
      );
    }
  });

  it('can never hand out the fake provider outside dev, even if validation were bypassed', () => {
    const env = validateEnv({});
    expect(() =>
      createPaymentProvider({ ...env, APP_ENV: 'prod', PAYMENTS_PROVIDER: 'fake' }),
    ).toThrow(/only allowed/);
    expect(() =>
      createPaymentProvider({ ...env, APP_ENV: 'staging', PAYMENTS_PROVIDER: 'fake' }),
    ).toThrow(/only allowed/);
    expect(() =>
      createPaymentProvider({ ...env, NODE_ENV: 'production', PAYMENTS_PROVIDER: 'fake' }),
    ).toThrow(/only allowed/);
    // And outside dev the default is razorpay, never fake.
    expect(resolvePaymentsProvider({ ...env, APP_ENV: 'prod' })).toBe('razorpay');
  });

  it('the not-configured provider answers 503 PAYMENTS_NOT_CONFIGURED everywhere', async () => {
    const p = new NotConfiguredPaymentProvider();
    await expect(p.createOrder()).rejects.toMatchObject({
      response: { code: 'PAYMENTS_NOT_CONFIGURED' },
    });
    expect(() => p.verifySignature()).toThrow();
    expect(() => p.verifyWebhook()).toThrow();
  });
});

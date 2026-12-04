import 'reflect-metadata';
import { afterEach, describe, expect, it } from 'vitest';
import { THROTTLER_LIMIT } from '@nestjs/throttler/dist/throttler.constants.js';
import { AuthController } from '../../modules/users/auth.controller.js';
import { PaymentsController } from '../../modules/bookings/payments/payments.controller.js';
import { BookingsController } from '../../modules/bookings/bookings.controller.js';
import { WebhooksController } from '../../modules/bookings/payments/webhooks.controller.js';
import { validateEnv } from '../../config/env.js';
import { AUTH_RATE_LIMIT_DEFAULT, envLimit, PAYMENTS_RATE_LIMIT_DEFAULT } from './route-limits.js';

const limitOf = (fn: object): unknown => Reflect.getMetadata(`${THROTTLER_LIMIT}default`, fn);
const resolve = (v: unknown): number => (typeof v === 'function' ? (v as () => number)() : (v as number));

describe('route limits', () => {
  afterEach(() => {
    delete process.env['AUTH_RATE_LIMIT_MAX'];
    delete process.env['PAYMENTS_RATE_LIMIT_MAX'];
  });

  it('envLimit falls back on missing, zero, negative, fractional or junk values', () => {
    for (const v of [undefined, '0', '-3', '1.5', 'abc', '']) {
      if (v === undefined) delete process.env['X_LIMIT'];
      else process.env['X_LIMIT'] = v;
      expect(envLimit('X_LIMIT', 7)).toBe(7);
    }
    process.env['X_LIMIT'] = '42';
    expect(envLimit('X_LIMIT', 7)).toBe(42);
    delete process.env['X_LIMIT'];
  });

  it('POST /auth/session uses AUTH_RATE_LIMIT_MAX', () => {
    const m = limitOf(AuthController.prototype.session);
    expect(resolve(m)).toBe(AUTH_RATE_LIMIT_DEFAULT);
    process.env['AUTH_RATE_LIMIT_MAX'] = '3';
    expect(resolve(m)).toBe(3);
  });

  it('payment create/verify routes use PAYMENTS_RATE_LIMIT_MAX', () => {
    for (const fn of [PaymentsController.prototype.verify, BookingsController.prototype.pay]) {
      const m = limitOf(fn);
      expect(m, String(fn)).toBeTypeOf('function');
      expect(resolve(m)).toBe(PAYMENTS_RATE_LIMIT_DEFAULT);
      process.env['PAYMENTS_RATE_LIMIT_MAX'] = '5';
      expect(resolve(m)).toBe(5);
      delete process.env['PAYMENTS_RATE_LIMIT_MAX'];
    }
  });

  it('the webhook is not given the payments cap (Razorpay retries must not be throttled by it)', () => {
    const handlers = Object.getOwnPropertyNames(WebhooksController.prototype).filter((n) => n !== 'constructor');
    for (const h of handlers) {
      const m = limitOf((WebhooksController.prototype as unknown as Record<string, object>)[h]!);
      if (typeof m === 'function') expect(resolve(m)).not.toBe(PAYMENTS_RATE_LIMIT_DEFAULT);
    }
  });

  it('env schema defaults and rejects 0', () => {
    const base = { APP_ENV: 'dev' };
    const e = validateEnv(base);
    expect(e.AUTH_RATE_LIMIT_MAX).toBe(10);
    expect(e.PAYMENTS_RATE_LIMIT_MAX).toBe(20);
    expect(() => validateEnv({ ...base, AUTH_RATE_LIMIT_MAX: '0' })).toThrow();
  });
});

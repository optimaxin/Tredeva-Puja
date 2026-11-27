import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { validateEnv } from '../config/env.js';
import { MetricsAuthGuard } from './metrics-auth.guard.js';

const ctx = (authorization?: string) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }),
  }) as unknown as ExecutionContext;

const prodEnv = validateEnv({
  APP_ENV: 'prod',
  APP_DOMAIN: 'example.com',
  DATABASE_URL: 'postgresql://u:p@h:5432/d',
  REDIS_URL: 'redis://r:6379',
  CORS_ORIGINS: 'https://example.com',
  METRICS_TOKEN: 'super-secret-token-123',
  PII_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  PII_HASH_PEPPER: 'p'.repeat(32),
  SUPABASE_URL: 'https://abc.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 's'.repeat(40),
  R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_ACCESS_KEY_ID: 'k'.repeat(20),
  R2_SECRET_ACCESS_KEY: 's'.repeat(40),
  R2_BUCKET: 'tredeva-public',
  R2_PUBLIC_BASE_URL: 'https://img.example.com',
  RAZORPAY_KEY_ID: 'rzp_test_abcdefghij',
  RAZORPAY_KEY_SECRET: 'r'.repeat(24),
  RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(24),
  SELLER_LEGAL_NAME: 'Example Seva Pvt Ltd',
  SELLER_GSTIN: '29ABCDE1234F1Z5',
  SELLER_ADDRESS: '1 Example Road, Bengaluru 560001',
  SELLER_STATE: 'Karnataka',
  ZEPTOMAIL_TOKEN: 'zepto-token-for-tests-0123456789',
  ZEPTOMAIL_FROM_ADDRESS: 'noreply@example.com',
});

describe('MetricsAuthGuard', () => {
  it('is open in dev when no token is configured', () => {
    expect(new MetricsAuthGuard(validateEnv({})).canActivate(ctx())).toBe(true);
  });

  it('requires the bearer token in prod', () => {
    const guard = new MetricsAuthGuard(prodEnv);
    expect(guard.canActivate(ctx('Bearer super-secret-token-123'))).toBe(true);
    expect(() => guard.canActivate(ctx())).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx('Bearer wrong'))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx('super-secret-token-123'))).toThrow(UnauthorizedException);
  });

  it('enforces a configured token even in dev', () => {
    const guard = new MetricsAuthGuard(validateEnv({ METRICS_TOKEN: 'a-dev-token-0123456' }));
    expect(() => guard.canActivate(ctx())).toThrow(UnauthorizedException);
  });
});

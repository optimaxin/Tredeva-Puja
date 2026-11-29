import { validateEnv } from '../../config/env.js';

const prod = {
  APP_ENV: 'staging',
  APP_DOMAIN: 'x.example.com',
  DATABASE_URL: 'postgres://u:p@h/db',
  REDIS_URL: 'redis://h:6379',
  METRICS_TOKEN: 'm'.repeat(20),
  PII_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  PII_HASH_PEPPER: 'p'.repeat(40),
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(60),
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'a',
  R2_SECRET_ACCESS_KEY: 'b',
  R2_BUCKET: 'public-catalog',
  R2_PUBLIC_BASE_URL: 'https://img.example.com',
  RAZORPAY_KEY_ID: 'k',
  RAZORPAY_KEY_SECRET: 's',
  RAZORPAY_WEBHOOK_SECRET: 'w',
  ZEPTOMAIL_TOKEN: 't',
  ZEPTOMAIL_FROM_ADDRESS: 'a@example.com',
  CORS_ORIGINS: 'https://app.example.com',
};

describe('live video env (all optional)', () => {
  it('defaults: recording off, 90 days, nothing required in dev', () => {
    const env = validateEnv({});
    expect(env.LIVE_RECORDING_ENABLED).toBe(false);
    expect(env.LIVE_RECORDING_RETENTION_DAYS).toBe(90);
    expect(env.R2_RECORDINGS_BUCKET).toBeUndefined();
    expect(env.LIVEKIT_WEBHOOK_KEY).toBeUndefined();
    expect(validateEnv({ LIVE_RECORDING_ENABLED: 'true' }).LIVE_RECORDING_ENABLED).toBe(true);
  });

  it('refuses the recordings bucket being the public catalog bucket, in every environment', () => {
    expect(() =>
      validateEnv({ R2_BUCKET: 'same-bucket', R2_RECORDINGS_BUCKET: 'same-bucket' }),
    ).toThrow(/PRIVATE bucket/);
    expect(() => validateEnv({ ...prod, R2_RECORDINGS_BUCKET: 'public-catalog' })).toThrow(
      /PRIVATE bucket/,
    );
    expect(
      validateEnv({ R2_BUCKET: 'public-catalog', R2_RECORDINGS_BUCKET: 'private-recordings' })
        .R2_RECORDINGS_BUCKET,
    ).toBe('private-recordings');
  });

  it('a deploy without the feature stays valid; switching recording on in staging/prod needs the bucket and LiveKit', () => {
    expect(() => validateEnv(prod)).not.toThrow();
    expect(() => validateEnv({ ...prod, LIVE_RECORDING_ENABLED: 'true' })).toThrow(
      /R2_RECORDINGS_BUCKET/,
    );
    expect(() =>
      validateEnv({
        ...prod,
        LIVE_RECORDING_ENABLED: 'true',
        R2_RECORDINGS_BUCKET: 'private-recordings',
        LIVEKIT_URL: 'wss://lk.example.com',
        LIVEKIT_API_KEY: 'k',
        LIVEKIT_API_SECRET: 's',
      }),
    ).not.toThrow();
  });

  it('validates the retention days', () => {
    expect(() => validateEnv({ LIVE_RECORDING_RETENTION_DAYS: '0' })).toThrow();
    expect(validateEnv({ LIVE_RECORDING_RETENTION_DAYS: '30' }).LIVE_RECORDING_RETENTION_DAYS).toBe(
      30,
    );
  });
});

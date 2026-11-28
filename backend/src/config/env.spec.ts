import { EnvValidationError, validateEnv } from './env.js';

const prodBase = {
  APP_ENV: 'prod',
  NODE_ENV: 'production',
  APP_DOMAIN: 'example.com',
  DATABASE_URL: 'postgresql://u:p@db.example.com:6543/postgres',
  REDIS_URL: 'redis://redis:6379',
  CORS_ORIGINS: 'https://example.com, https://www.example.com',
  METRICS_TOKEN: 'x'.repeat(24),
  PII_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PII_HASH_PEPPER: 'p'.repeat(40),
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
};

const fakeServiceAccount = {
  project_id: 'demo-project',
  client_email: 'svc@demo-project.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
};

describe('validateEnv', () => {
  it('boots in dev with an empty environment, applying defaults', () => {
    const env = validateEnv({});
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      APP_ENV: 'dev',
      RATE_LIMIT_TTL_SECONDS: 60,
      RATE_LIMIT_MAX: 120,
      CORS_ORIGINS: [],
    });
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.REDIS_URL).toBeUndefined();
    expect(env.SENTRY_DSN).toBeUndefined();
  });

  it('treats empty strings as unset and coerces numbers', () => {
    const env = validateEnv({ PORT: '5001', DATABASE_URL: '', SENTRY_DSN: '' });
    expect(env.PORT).toBe(5001);
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.SENTRY_DSN).toBeUndefined();
  });

  it('accepts a complete prod config and splits CORS origins', () => {
    const env = validateEnv(prodBase);
    expect(env.CORS_ORIGINS).toEqual(['https://example.com', 'https://www.example.com']);
  });

  it.each([
    'DATABASE_URL',
    'REDIS_URL',
    'APP_DOMAIN',
    'METRICS_TOKEN',
    'CORS_ORIGINS',
    'PII_ENCRYPTION_KEY',
    'PII_HASH_PEPPER',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET',
    'R2_PUBLIC_BASE_URL',
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'ZEPTOMAIL_TOKEN',
    'ZEPTOMAIL_FROM_ADDRESS',
  ])('requires %s in staging/prod', (key) => {
    const raw: Record<string, string | undefined> = { ...prodBase, APP_ENV: 'staging' };
    delete raw[key];
    expect(() => validateEnv(raw)).toThrow(EnvValidationError);
    expect(() => validateEnv(raw)).toThrow(new RegExp(`${key}: .*required`));
  });

  it('reports every problem at once with a readable message', () => {
    try {
      validateEnv({ APP_ENV: 'prod' });
      expect.unreachable();
    } catch (e) {
      const err = e as EnvValidationError;
      expect(err.message).toContain('Invalid environment configuration:');
      expect(err.message).toContain('APP_DOMAIN:');
      expect(err.message).toContain('REDIS_URL:');
      expect(err.message).toContain('DATABASE_URL: required when APP_ENV is staging or prod');
      expect(err.issues.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('rejects a non-numeric PORT with a clear message', () => {
    expect(() => validateEnv({ PORT: 'abc' })).toThrow(/PORT: .*number/);
  });

  it('rejects an unknown APP_ENV and malformed URLs', () => {
    expect(() => validateEnv({ APP_ENV: 'production' })).toThrow(/APP_ENV/);
    expect(() => validateEnv({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ REDIS_URL: 'not a url' })).toThrow(/REDIS_URL/);
  });

  it('rejects wildcard CORS and short metrics tokens in prod', () => {
    expect(() => validateEnv({ ...prodBase, CORS_ORIGINS: '*' })).toThrow(/wildcard/);
    expect(() => validateEnv({ ...prodBase, METRICS_TOKEN: 'short' })).toThrow(/at least 16/);
  });

  describe('Phase 2 identity settings', () => {
    it('leaves PII key, pepper and Firebase credentials unset in dev', () => {
      const env = validateEnv({});
      expect(env.PII_ENCRYPTION_KEY).toBeUndefined();
      expect(env.PII_HASH_PEPPER).toBeUndefined();
      expect(env.FIREBASE_SERVICE_ACCOUNT_JSON).toBeUndefined();
    });

    it('accepts a valid 32-byte base64 key and a long pepper', () => {
      const env = validateEnv(prodBase);
      expect(env.PII_ENCRYPTION_KEY).toBe(prodBase.PII_ENCRYPTION_KEY);
    });

    it.each([
      ['too short', Buffer.alloc(16).toString('base64')],
      ['too long', Buffer.alloc(33).toString('base64')],
      ['not base64', 'not-a-key!!'],
    ])('rejects an encryption key that is %s', (_label, key) => {
      expect(() => validateEnv({ ...prodBase, PII_ENCRYPTION_KEY: key })).toThrow(
        /PII_ENCRYPTION_KEY: .*32 random bytes/,
      );
    });

    it('rejects a short pepper', () => {
      expect(() => validateEnv({ ...prodBase, PII_HASH_PEPPER: 'short' })).toThrow(
        /PII_HASH_PEPPER: .*at least 32/,
      );
    });

    it('accepts the service account as raw JSON or base64 JSON', () => {
      const json = JSON.stringify(fakeServiceAccount);
      expect(
        validateEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: json }).FIREBASE_SERVICE_ACCOUNT_JSON,
      ).toBe(json);
      const b64 = Buffer.from(json).toString('base64');
      expect(
        validateEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: b64 }).FIREBASE_SERVICE_ACCOUNT_JSON,
      ).toBe(b64);
    });

    it('rejects a malformed service account without echoing its value', () => {
      const secret = '{"private_key":"super-secret-material"}';
      try {
        validateEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: secret });
        expect.unreachable();
      } catch (e) {
        const err = e as EnvValidationError;
        expect(err.message).toContain('FIREBASE_SERVICE_ACCOUNT_JSON');
        expect(err.message).not.toContain('super-secret-material');
      }
    });
  });
  describe('FIREBASE_AUTH_EMULATOR_HOST (dev only)', () => {
    it('is accepted in dev with a project id', () => {
      const env = validateEnv({
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIREBASE_PROJECT_ID: 'demo-project',
      });
      expect(env.FIREBASE_AUTH_EMULATOR_HOST).toBe('127.0.0.1:9099');
    });

    it('requires FIREBASE_PROJECT_ID', () => {
      expect(() => validateEnv({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toThrow(
        /FIREBASE_PROJECT_ID/,
      );
    });

    it('rejects a malformed host', () => {
      expect(() =>
        validateEnv({ FIREBASE_AUTH_EMULATOR_HOST: 'http://localhost', FIREBASE_PROJECT_ID: 'x' }),
      ).toThrow(/host:port/);
    });

    it.each(['staging', 'prod'])('is rejected when APP_ENV=%s', (APP_ENV) => {
      expect(() =>
        validateEnv({
          ...prodBase,
          APP_ENV,
          FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
          FIREBASE_PROJECT_ID: 'x',
        }),
      ).toThrow(/Auth Emulator/);
    });

    it('is rejected when NODE_ENV=production even if APP_ENV=dev', () => {
      expect(() =>
        validateEnv({
          NODE_ENV: 'production',
          APP_ENV: 'dev',
          FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
          FIREBASE_PROJECT_ID: 'x',
        }),
      ).toThrow(/Auth Emulator/);
    });
  });
});

describe('validateEnv: private KYC storage', () => {
  it('is optional in dev and defaults the bucket name', () => {
    const env = validateEnv({});
    expect(env.SUPABASE_URL).toBeUndefined();
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(env.KYC_BUCKET).toBe('kyc-documents');
  });

  it('treats empty strings as unset', () => {
    const env = validateEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', KYC_BUCKET: '' });
    expect(env.SUPABASE_URL).toBeUndefined();
    expect(env.KYC_BUCKET).toBe('kyc-documents');
  });

  it('accepts a complete prod config with the storage settings', () => {
    const env = validateEnv({ ...prodBase, KYC_BUCKET: 'kyc-prod' });
    expect(env.SUPABASE_URL).toBe('https://abc.supabase.co');
    expect(env.KYC_BUCKET).toBe('kyc-prod');
  });

  it('rejects a malformed URL, a tiny key and a bad bucket name', () => {
    expect(() => validateEnv({ SUPABASE_URL: 'not a url' })).toThrow(/SUPABASE_URL/);
    expect(() => validateEnv({ SUPABASE_URL: 'ftp://abc.supabase.co' })).toThrow(/SUPABASE_URL/);
    expect(() => validateEnv({ SUPABASE_SERVICE_ROLE_KEY: 'short' })).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY/,
    );
    expect(() => validateEnv({ KYC_BUCKET: 'Has Spaces' })).toThrow(/KYC_BUCKET/);
  });
});

describe('validateEnv: public image storage (R2)', () => {
  it('is optional in dev', () => {
    const env = validateEnv({});
    expect(env.R2_ACCOUNT_ID).toBeUndefined();
    expect(env.R2_BUCKET).toBeUndefined();
    expect(env.R2_PUBLIC_BASE_URL).toBeUndefined();
  });

  it('treats empty strings as unset', () => {
    const env = validateEnv({ R2_ACCOUNT_ID: '', R2_BUCKET: '', R2_PUBLIC_BASE_URL: '' });
    expect(env.R2_ACCOUNT_ID).toBeUndefined();
    expect(env.R2_PUBLIC_BASE_URL).toBeUndefined();
  });

  it('rejects a malformed account id, bucket and base URL', () => {
    expect(() => validateEnv({ R2_ACCOUNT_ID: 'short' })).toThrow(/R2_ACCOUNT_ID/);
    expect(() => validateEnv({ R2_BUCKET: 'Has Spaces' })).toThrow(/R2_BUCKET/);
    expect(() => validateEnv({ R2_PUBLIC_BASE_URL: 'not a url' })).toThrow(/R2_PUBLIC_BASE_URL/);
  });
});

describe('validateEnv: hiring (Firebase web API key, Turnstile)', () => {
  it('both are optional and empty strings count as unset', () => {
    const env = validateEnv({ FIREBASE_WEB_API_KEY: '', TURNSTILE_SECRET_KEY: '  ' });
    expect(env.FIREBASE_WEB_API_KEY).toBeUndefined();
    expect(env.TURNSTILE_SECRET_KEY).toBeUndefined();
  });

  it('the Firebase web API key works in dev', () => {
    expect(validateEnv({ FIREBASE_WEB_API_KEY: 'AIzaSyDemo' }).FIREBASE_WEB_API_KEY).toBe(
      'AIzaSyDemo',
    );
  });

  it('the Firebase web API key is rejected in staging and prod and with NODE_ENV=production', () => {
    expect(() => validateEnv({ ...prodBase, FIREBASE_WEB_API_KEY: 'AIzaSyDemo' })).toThrow(
      /FIREBASE_WEB_API_KEY/,
    );
    expect(() =>
      validateEnv({ ...prodBase, APP_ENV: 'staging', FIREBASE_WEB_API_KEY: 'AIzaSyDemo' }),
    ).toThrow(/FIREBASE_WEB_API_KEY/);
    expect(() =>
      validateEnv({ NODE_ENV: 'production', FIREBASE_WEB_API_KEY: 'AIzaSyDemo' }),
    ).toThrow(/FIREBASE_WEB_API_KEY/);
  });

  it('Turnstile is allowed everywhere', () => {
    expect(
      validateEnv({ ...prodBase, TURNSTILE_SECRET_KEY: 't'.repeat(20) }).TURNSTILE_SECRET_KEY,
    ).toBe('t'.repeat(20));
  });

  describe('Phase 5 background jobs', () => {
    it('runs workers in-process by default and parses the switches', () => {
      const env = validateEnv({});
      expect(env.WORKERS_ENABLED).toBe(true);
      expect(env.QUEUE_CONCURRENCY).toBe(5);
      expect(env.OUTBOX_POLL_INTERVAL_MS).toBe(5000);
      expect(validateEnv({ WORKERS_ENABLED: 'false' }).WORKERS_ENABLED).toBe(false);
      expect(validateEnv({ WORKERS_ENABLED: '' }).WORKERS_ENABLED).toBe(true);
      expect(validateEnv({ ...prodBase, WORKERS_ENABLED: '0' }).WORKERS_ENABLED).toBe(false);
    });

    it('bounds the queue settings', () => {
      expect(() => validateEnv({ QUEUE_CONCURRENCY: '0' })).toThrow(/QUEUE_CONCURRENCY/);
      expect(() => validateEnv({ OUTBOX_POLL_INTERVAL_MS: '10' })).toThrow(
        /OUTBOX_POLL_INTERVAL_MS/,
      );
    });
  });

  describe('Phase 5 payments settings', () => {
    it('leaves every payment setting unset in dev and defaults the invoice bucket', () => {
      const env = validateEnv({});
      expect(env.PAYMENTS_PROVIDER).toBeUndefined();
      expect(env.RAZORPAY_KEY_ID).toBeUndefined();
      expect(env.BOOKING_PRICING_ALLOW_PLACEHOLDER).toBeUndefined();
      expect(env.INVOICE_BUCKET).toBe('invoices');
    });

    it('allows the fake provider only in dev', () => {
      expect(validateEnv({ PAYMENTS_PROVIDER: 'fake' }).PAYMENTS_PROVIDER).toBe('fake');
      for (const APP_ENV of ['staging', 'prod']) {
        expect(() => validateEnv({ ...prodBase, APP_ENV, PAYMENTS_PROVIDER: 'fake' })).toThrow(
          /PAYMENTS_PROVIDER: .*fake payment provider/,
        );
      }
      expect(() => validateEnv({ NODE_ENV: 'production', PAYMENTS_PROVIDER: 'fake' })).toThrow(
        /PAYMENTS_PROVIDER/,
      );
    });

    it('accepts razorpay in prod and rejects unknown providers', () => {
      expect(validateEnv({ ...prodBase, PAYMENTS_PROVIDER: 'razorpay' }).PAYMENTS_PROVIDER).toBe(
        'razorpay',
      );
      expect(() => validateEnv({ PAYMENTS_PROVIDER: 'stripe' })).toThrow(/PAYMENTS_PROVIDER/);
    });

    it.each(['SELLER_LEGAL_NAME', 'SELLER_GSTIN', 'SELLER_ADDRESS', 'SELLER_STATE'])(
      'does not require %s in staging/prod (the seller lives in the admin panel)',
      (key) => {
        const raw: Record<string, string | undefined> = { ...prodBase, APP_ENV: 'prod' };
        delete raw[key];
        expect(() => validateEnv(raw)).not.toThrow();
      },
    );

    it('validates the GSTIN shape and parses the placeholder escape hatch', () => {
      expect(() => validateEnv({ SELLER_GSTIN: 'not-a-gstin' })).toThrow(/SELLER_GSTIN/);
      expect(validateEnv({ BOOKING_PRICING_ALLOW_PLACEHOLDER: 'true' })).toMatchObject({
        BOOKING_PRICING_ALLOW_PLACEHOLDER: true,
      });
      expect(validateEnv({ BOOKING_PRICING_ALLOW_PLACEHOLDER: '' })).toMatchObject({
        BOOKING_PRICING_ALLOW_PLACEHOLDER: undefined,
      });
      expect(validateEnv({ BOOKING_PRICING_ALLOW_PLACEHOLDER: 'false' })).toMatchObject({
        BOOKING_PRICING_ALLOW_PLACEHOLDER: false,
      });
    });
  });
});

describe('validateEnv: slice 5c (email, reconciliation)', () => {
  it('email is optional in dev, with a default sender name and the India endpoint', () => {
    const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test' });
    expect(env.ZEPTOMAIL_TOKEN).toBeUndefined();
    expect(env.ZEPTOMAIL_FROM_NAME).toBe('Tredeva Puja');
    expect(env.ZEPTOMAIL_API_URL).toBe('https://api.zeptomail.in/v1.1/email');
    expect(env.RECONCILIATION_ENABLED).toBeUndefined();
  });

  it('validates the sender address and the endpoint, and parses the reconciliation switch', () => {
    const base = { APP_ENV: 'dev', NODE_ENV: 'test' };
    expect(() => validateEnv({ ...base, ZEPTOMAIL_FROM_ADDRESS: 'not-an-email' })).toThrow(
      EnvValidationError,
    );
    expect(() => validateEnv({ ...base, ZEPTOMAIL_API_URL: 'http://insecure.example' })).toThrow(
      EnvValidationError,
    );
    expect(validateEnv({ ...base, RECONCILIATION_ENABLED: 'true' }).RECONCILIATION_ENABLED).toBe(
      true,
    );
    expect(validateEnv({ ...base, RECONCILIATION_ENABLED: 'false' }).RECONCILIATION_ENABLED).toBe(
      false,
    );
  });
});

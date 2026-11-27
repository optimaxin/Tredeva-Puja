import type { DecodedIdToken } from 'firebase-admin/auth';
import { validateEnv } from '../../config/env.js';
import {
  FirebaseAdminService,
  mapFirebaseError,
  toVerifiedToken,
} from './firebase-admin.service.js';
import { TokenVerificationError } from './token-verifier.js';

describe('mapFirebaseError', () => {
  it('maps revocation to revoked', () => {
    expect(mapFirebaseError({ code: 'auth/id-token-revoked' }).kind).toBe('revoked');
  });

  it.each([
    'auth/id-token-expired',
    'auth/argument-error',
    'auth/user-disabled',
    'auth/user-not-found',
    'auth/invalid-id-token',
  ])('maps %s to invalid', (code) => {
    expect(mapFirebaseError({ code }).kind).toBe('invalid');
  });

  it.each([
    { code: 'auth/internal-error' },
    { code: 'auth/network-request-failed' },
    new Error('x'),
    null,
  ])('treats provider/network failures as unavailable, not as a bad token', (err) => {
    expect(mapFirebaseError(err).kind).toBe('unavailable');
  });
});

describe('toVerifiedToken', () => {
  it('extracts identity fields and ignores non-string / malformed claims', () => {
    const decoded = {
      uid: 'u1',
      email: 'a@b.in',
      phone_number: '+919876543210',
      name: 'Asha',
      picture: 'https://x/y.png',
      roles: ['customer', 5, 'admin'],
    } as unknown as DecodedIdToken;
    expect(toVerifiedToken(decoded)).toEqual({
      uid: 'u1',
      email: 'a@b.in',
      phoneNumber: '+919876543210',
      phoneVerified: false,
      name: 'Asha',
      picture: 'https://x/y.png',
      roleClaims: ['customer', 'admin'],
    });
    expect(
      toVerifiedToken({ uid: 'u2', roles: 'admin' } as unknown as DecodedIdToken).roleClaims,
    ).toEqual([]);
  });
});

describe('toVerifiedToken phoneVerified', () => {
  const PHONE = '+919876543210';
  const map = (extra: Record<string, unknown>) =>
    toVerifiedToken({ uid: 'u', ...extra } as unknown as DecodedIdToken);

  it('true for an OTP phone sign-in token', () => {
    const t = map({
      phone_number: PHONE,
      firebase: { sign_in_provider: 'phone', identities: { phone: [PHONE] } },
    });
    expect(t.phoneVerified).toBe(true);
    expect(t.phoneNumber).toBe(PHONE);
  });

  it('true for a google token with a phone linked afterwards', () => {
    const t = map({
      email: 'a@b.in',
      phone_number: PHONE,
      firebase: {
        sign_in_provider: 'google.com',
        identities: { 'google.com': ['123'], email: ['a@b.in'], phone: [PHONE] },
      },
    });
    expect(t.phoneVerified).toBe(true);
  });

  it('false for a google token without a phone', () => {
    const t = map({
      email: 'a@b.in',
      firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['123'] } },
    });
    expect(t.phoneVerified).toBe(false);
    expect(t.phoneNumber).toBeUndefined();
  });

  it('false when phone_number is present but not backed by identities.phone', () => {
    expect(
      map({
        phone_number: PHONE,
        firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['123'] } },
      }).phoneVerified,
    ).toBe(false);
    expect(map({ phone_number: PHONE }).phoneVerified).toBe(false);
    expect(map({ phone_number: PHONE, firebase: { identities: null } }).phoneVerified).toBe(false);
  });

  it('false when identities.phone lists a different number, is not an array, or the claim is empty', () => {
    expect(
      map({ phone_number: PHONE, firebase: { identities: { phone: ['+911111111111'] } } })
        .phoneVerified,
    ).toBe(false);
    expect(
      map({ phone_number: PHONE, firebase: { identities: { phone: PHONE } } }).phoneVerified,
    ).toBe(false);
    expect(map({ phone_number: '', firebase: { identities: { phone: [''] } } }).phoneVerified).toBe(
      false,
    );
    expect(map({ phone_number: 5, firebase: { identities: { phone: [5] } } }).phoneVerified).toBe(
      false,
    );
  });
});

describe('FirebaseAdminService without credentials or project id', () => {
  const service = new FirebaseAdminService(validateEnv({}));

  it('is not configured', () => {
    expect(service.isConfigured()).toBe(false);
  });

  it('refuses to verify and skips claim writes instead of throwing', async () => {
    await expect(service.verify('token')).rejects.toMatchObject({ kind: 'not_configured' });
    await expect(service.verify('token')).rejects.toBeInstanceOf(TokenVerificationError);
    await expect(service.setRoleClaims('uid', ['customer'])).resolves.toBeUndefined();
  });
});

describe('FirebaseAdminService in emulator mode', () => {
  const original = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  afterEach(() => {
    if (original === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    else process.env.FIREBASE_AUTH_EMULATOR_HOST = original;
  });

  it('is configured without a service account and points firebase-admin at the emulator', () => {
    const env = validateEnv({
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: 'demo-emulator-project',
    });
    const service = new FirebaseAdminService(env);
    expect(service.isConfigured()).toBe(true);
    expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBe('127.0.0.1:9099');
  });
});

describe('FirebaseAdminService dev fallback (project id, no credentials)', () => {
  it('is configured in dev with only a project id', () => {
    const env = validateEnv({ FIREBASE_PROJECT_ID: 'demo-fallback-project' });
    expect(new FirebaseAdminService(env).isConfigured()).toBe(true);
  });

  it('is NOT configured without a project id', () => {
    expect(new FirebaseAdminService(validateEnv({})).isConfigured()).toBe(false);
  });

  it('is NOT used outside APP_ENV=dev (staging/prod still require a service account)', () => {
    const env = validateEnv({
      APP_ENV: 'staging',
      APP_DOMAIN: 'staging.example.com',
      DATABASE_URL: 'postgresql://u:p@db.example.com:5432/postgres',
      REDIS_URL: 'redis://redis:6379',
      CORS_ORIGINS: 'https://staging.example.com',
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
      FIREBASE_PROJECT_ID: 'demo-fallback-project',
    });
    expect(new FirebaseAdminService(env).isConfigured()).toBe(false);
  });

  it('is NOT used when NODE_ENV=production even with APP_ENV=dev', () => {
    const env = validateEnv({
      NODE_ENV: 'production',
      APP_ENV: 'dev',
      FIREBASE_PROJECT_ID: 'demo-fallback-project',
    });
    expect(new FirebaseAdminService(env).isConfigured()).toBe(false);
  });

  it('rejects a garbage token as invalid (not as unavailable or not configured)', async () => {
    const env = validateEnv({ FIREBASE_PROJECT_ID: 'demo-fallback-project' });
    await expect(new FirebaseAdminService(env).verify('abc.def.ghi')).rejects.toMatchObject({
      kind: 'invalid',
    });
  });
});

describe('toVerifiedToken signInProvider', () => {
  const map = (extra: Record<string, unknown>) =>
    toVerifiedToken({ uid: 'u', ...extra } as unknown as DecodedIdToken);

  it('exposes firebase.sign_in_provider', () => {
    expect(map({ firebase: { sign_in_provider: 'password' } }).signInProvider).toBe('password');
    expect(map({ firebase: { sign_in_provider: 'google.com' } }).signInProvider).toBe('google.com');
    expect(map({ firebase: { sign_in_provider: 'phone' } }).signInProvider).toBe('phone');
  });

  it('is undefined when the claim is missing or not a string', () => {
    expect(map({}).signInProvider).toBeUndefined();
    expect(map({ firebase: {} }).signInProvider).toBeUndefined();
    expect(map({ firebase: { sign_in_provider: 5 } }).signInProvider).toBeUndefined();
  });
});

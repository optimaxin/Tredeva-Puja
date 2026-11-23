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
      name: 'Asha',
      picture: 'https://x/y.png',
      roleClaims: ['customer', 'admin'],
    });
    expect(
      toVerifiedToken({ uid: 'u2', roles: 'admin' } as unknown as DecodedIdToken).roleClaims,
    ).toEqual([]);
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

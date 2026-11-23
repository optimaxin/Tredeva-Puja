import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { validateEnv } from '../../config/env.js';
import { createPiiCrypto } from './crypto.module.js';
import { CryptoError, keyRingFromBase64 } from './aes-gcm.js';
import { PII_FIELDS, PiiCrypto } from './pii-crypto.js';

const pepper = 'p'.repeat(40);
const crypto1 = new PiiCrypto(keyRingFromBase64(randomBytes(32).toString('base64')), pepper);

describe('PiiCrypto', () => {
  it('round-trips per field and handles nulls', () => {
    const enc = crypto1.encrypt(PII_FIELDS.userPhone, '+919876543210');
    expect(crypto1.decrypt(PII_FIELDS.userPhone, enc)).toBe('+919876543210');
    expect(crypto1.encryptNullable(PII_FIELDS.addressLine2, null)).toBeNull();
    expect(crypto1.decryptNullable(PII_FIELDS.addressLine2, null)).toBeNull();
    expect(crypto1.decryptNullable(PII_FIELDS.addressLine2, undefined)).toBeNull();
  });

  it('refuses to decrypt a value under a different field label', () => {
    const enc = crypto1.encrypt(PII_FIELDS.userEmail, 'a@b.in');
    expect(() => crypto1.decrypt(PII_FIELDS.userPhone, enc)).toThrow(CryptoError);
  });

  it('exposes blind indexes and the Aadhaar helper using the pepper', () => {
    expect(crypto1.phoneHash('+91 98765 43210')).toBe(crypto1.phoneHash('+919876543210'));
    expect(crypto1.emailHash('A@B.in')).toBe(crypto1.emailHash('a@b.in'));
    expect(crypto1.aadhaarHash('1234 5678 9012')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('createPiiCrypto', () => {
  it('uses the configured key and pepper', () => {
    const key = randomBytes(32).toString('base64');
    const env = validateEnv({ PII_ENCRYPTION_KEY: key, PII_HASH_PEPPER: pepper });
    const a = createPiiCrypto(env, new Logger());
    const b = new PiiCrypto(keyRingFromBase64(key), pepper);
    expect(b.decrypt(PII_FIELDS.userEmail, a.encrypt(PII_FIELDS.userEmail, 'x@y.in'))).toBe(
      'x@y.in',
    );
    expect(a.phoneHash('123456')).toBe(b.phoneHash('123456'));
  });

  it('generates ephemeral values in dev with a loud warning', () => {
    const warn = vi.fn();
    const crypto = createPiiCrypto(validateEnv({}), { warn } as unknown as Logger);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]?.[0]).toMatch(/EPHEMERAL key/);
    expect(warn.mock.calls[1]?.[0]).toMatch(/EPHEMERAL pepper/);
    const enc = crypto.encrypt(PII_FIELDS.userEmail, 'x@y.in');
    expect(crypto.decrypt(PII_FIELDS.userEmail, enc)).toBe('x@y.in');
    // A second process gets a different key.
    const other = createPiiCrypto(validateEnv({}), { warn: vi.fn() } as unknown as Logger);
    expect(() => other.decrypt(PII_FIELDS.userEmail, enc)).toThrow(CryptoError);
  });

  it('refuses to invent keys outside dev', () => {
    const env = { ...validateEnv({}), APP_ENV: 'prod' as const };
    expect(() => createPiiCrypto(env, new Logger())).toThrow(/PII_ENCRYPTION_KEY is required/);
  });
});

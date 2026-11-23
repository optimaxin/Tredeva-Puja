import { randomBytes } from 'node:crypto';
import {
  CryptoError,
  decrypt,
  encrypt,
  envelopeVersion,
  keyRingFromBase64,
  parseKey,
  type KeyRing,
} from './aes-gcm.js';

const key1 = randomBytes(32);
const key2 = randomBytes(32);
const ring1: KeyRing = { currentVersion: 'v1', keys: { v1: key1 } };

describe('AES-256-GCM envelope', () => {
  it('round-trips and uses the v1:<iv>:<tag>:<ciphertext> format', () => {
    const envelope = encrypt(ring1, '+919876543210');
    const parts = envelope.split(':');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('v1');
    expect(Buffer.from(parts[1] as string, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[2] as string, 'base64')).toHaveLength(16);
    expect(envelope).not.toContain('9876543210');
    expect(decrypt(ring1, envelope)).toBe('+919876543210');
  });

  it('uses a fresh IV so equal plaintexts give different ciphertexts', () => {
    expect(encrypt(ring1, 'same')).not.toBe(encrypt(ring1, 'same'));
  });

  it.each([
    ['empty string', ''],
    ['unicode (Devanagari + emoji)', 'सीता राम 🙏 अंधेरी'],
    ['colon separators in the plaintext', 'a:b:c:d'],
    ['long text', 'x'.repeat(10_000)],
  ])('round-trips %s', (_label, text) => {
    expect(decrypt(ring1, encrypt(ring1, text))).toBe(text);
  });

  it('detects tampering with any part of the envelope', () => {
    const [v, iv, tag, body] = encrypt(ring1, 'secret value').split(':') as [
      string,
      string,
      string,
      string,
    ];
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] = (buf[0] as number) ^ 0x01;
      return buf.toString('base64');
    };
    expect(() => decrypt(ring1, [v, flip(iv), tag, body].join(':'))).toThrow(CryptoError);
    expect(() => decrypt(ring1, [v, iv, flip(tag), body].join(':'))).toThrow(CryptoError);
    expect(() => decrypt(ring1, [v, iv, tag, flip(body)].join(':'))).toThrow(CryptoError);
  });

  it('fails with the wrong key', () => {
    const envelope = encrypt(ring1, 'secret');
    const other: KeyRing = { currentVersion: 'v1', keys: { v1: key2 } };
    expect(() => decrypt(other, envelope)).toThrow(/Decryption failed/);
  });

  it('binds optional AAD: a ciphertext from another column is rejected', () => {
    const envelope = encrypt(ring1, 'a@b.in', 'users.email');
    expect(decrypt(ring1, envelope, 'users.email')).toBe('a@b.in');
    expect(() => decrypt(ring1, envelope, 'users.phone')).toThrow(CryptoError);
    expect(() => decrypt(ring1, envelope)).toThrow(CryptoError);
  });

  it.each([
    'garbage',
    '',
    'v1:a:b',
    'v1:a:b:c:d',
    'v1:AAAA:AAAA:AAAA', // iv/tag too short
  ])('rejects malformed envelope %j', (bad) => {
    expect(() => decrypt(ring1, bad)).toThrow(CryptoError);
  });

  describe('key rotation', () => {
    const rotated: KeyRing = { currentVersion: 'v2', keys: { v1: key1, v2: key2 } };

    it('encrypts new data with the current version and still reads old versions', () => {
      const old = encrypt(ring1, 'legacy');
      const fresh = encrypt(rotated, 'new');
      expect(envelopeVersion(old)).toBe('v1');
      expect(envelopeVersion(fresh)).toBe('v2');
      expect(decrypt(rotated, old)).toBe('legacy');
      expect(decrypt(rotated, fresh)).toBe('new');
    });

    it('fails clearly when the old key was dropped from the ring', () => {
      const old = encrypt(ring1, 'legacy');
      const dropped: KeyRing = { currentVersion: 'v2', keys: { v2: key2 } };
      expect(() => decrypt(dropped, old)).toThrow(/No key for ciphertext version v1/);
    });

    it('cannot decrypt a v2 envelope relabelled as v1', () => {
      const fresh = encrypt(rotated, 'new');
      expect(() => decrypt(rotated, fresh.replace(/^v2/, 'v1'))).toThrow(CryptoError);
    });
  });

  it('validates key material', () => {
    expect(() => parseKey(Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
    expect(keyRingFromBase64(key1.toString('base64')).currentVersion).toBe('v1');
    expect(() => encrypt({ currentVersion: 'v9', keys: { v1: key1 } }, 'x')).toThrow(CryptoError);
    expect(() => encrypt({ currentVersion: 'v1', keys: { v1: Buffer.alloc(8) } }, 'x')).toThrow(
      CryptoError,
    );
  });

  it('envelopeVersion returns null for non-envelopes', () => {
    expect(envelopeVersion('plain text')).toBeNull();
  });
});

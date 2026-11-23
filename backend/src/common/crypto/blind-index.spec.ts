import { aadhaarHash } from './aadhaar.js';
import { blindIndex, normalizeEmail, normalizePhone } from './blind-index.js';
import { CryptoError } from './aes-gcm.js';

const pepper = 'pepper-'.repeat(6);

describe('blind index', () => {
  it('is deterministic, hex and does not contain the plaintext', () => {
    const a = blindIndex(pepper, 'email', 'asha@example.com');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(blindIndex(pepper, 'email', 'asha@example.com'));
    expect(a).not.toContain('asha');
  });

  it('normalises email case/whitespace and phone formatting', () => {
    expect(blindIndex(pepper, 'email', '  Asha@Example.COM ')).toBe(
      blindIndex(pepper, 'email', 'asha@example.com'),
    );
    expect(normalizePhone('+91 98765-43210')).toBe('+919876543210');
    expect(blindIndex(pepper, 'phone', '+91 98765 43210')).toBe(
      blindIndex(pepper, 'phone', '+919876543210'),
    );
    expect(normalizeEmail(' A@B.C ')).toBe('a@b.c');
  });

  it('depends on the pepper and on the kind', () => {
    expect(blindIndex(pepper, 'email', 'x@y.z')).not.toBe(
      blindIndex(`${pepper}!`, 'email', 'x@y.z'),
    );
    expect(blindIndex(pepper, 'phone', '123456')).not.toBe(blindIndex(pepper, 'email', '123456'));
  });
});

describe('aadhaarHash', () => {
  it('is sha256(pepper + number) in hex and ignores spaces and hyphens', () => {
    const h = aadhaarHash(pepper, '1234 5678 9012');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(aadhaarHash(pepper, '123456789012'));
    expect(h).toBe(aadhaarHash(pepper, '1234-5678-9012'));
    expect(h).not.toContain('1234');
  });

  it('changes with the pepper', () => {
    expect(aadhaarHash(pepper, '123456789012')).not.toBe(aadhaarHash('other', '123456789012'));
  });

  it.each(['', '12345', '1234567890123', 'abcdefghijkl'])('rejects %j', (bad) => {
    expect(() => aadhaarHash(pepper, bad)).toThrow(CryptoError);
  });
});

describe('blindIndex (pan)', () => {
  it('ignores case and surrounding spaces and differs from the other kinds', () => {
    expect(blindIndex(pepper, 'pan', ' abcde1234f ')).toBe(blindIndex(pepper, 'pan', 'ABCDE1234F'));
    expect(blindIndex(pepper, 'pan', 'ABCDE1234F')).not.toBe(
      blindIndex(pepper, 'email', 'ABCDE1234F'),
    );
    expect(blindIndex(pepper, 'pan', 'ABCDE1234F')).toMatch(/^[0-9a-f]{64}$/);
    expect(blindIndex(pepper, 'pan', 'ABCDE1234F')).not.toBe(
      blindIndex('other', 'pan', 'ABCDE1234F'),
    );
  });
});

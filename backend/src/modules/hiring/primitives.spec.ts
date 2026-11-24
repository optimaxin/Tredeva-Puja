import { describe, expect, it } from 'vitest';
import {
  generateAccessToken,
  hashAccessToken,
  hashesEqual,
  looksLikeAccessToken,
} from './access-token.js';
import { generateReferenceCode, normalizeReference } from './reference-code.js';
import { generateTemporaryPassword } from './temp-password.js';

describe('access tokens', () => {
  it('are 43 url-safe characters, unique, and hash to a stable sha256', () => {
    const a = generateAccessToken();
    const b = generateAccessToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashAccessToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toContain(a.token);
  });
  it('shape check rejects anything else', () => {
    expect(looksLikeAccessToken(generateAccessToken().token)).toBe(true);
    for (const bad of [
      undefined,
      '',
      'abc',
      'A'.repeat(42),
      'A'.repeat(44),
      `${'A'.repeat(42)}!`,
      ' '.repeat(43),
    ]) {
      expect(looksLikeAccessToken(bad)).toBe(false);
    }
  });
  it('compares hashes in constant time and by value', () => {
    const { hash } = generateAccessToken();
    expect(hashesEqual(hash, hash)).toBe(true);
    expect(hashesEqual(hash, `${hash.slice(0, -1)}0`)).toBe(hash.endsWith('0'));
    expect(hashesEqual(hash, 'short')).toBe(false);
  });
});

describe('reference codes', () => {
  it('look like TP-XXXXXX with unambiguous characters only', () => {
    for (let i = 0; i < 200; i++) expect(generateReferenceCode()).toMatch(/^TP-[A-HJ-NP-Z2-9]{6}$/);
    const codes = new Set(Array.from({ length: 200 }, generateReferenceCode));
    expect(codes.size).toBeGreaterThan(190);
  });
  it('normalise case and whitespace, and reject the rest', () => {
    expect(normalizeReference(' tp-7kq2m9 ')).toBe('TP-7KQ2M9');
    for (const bad of [
      'TP-7KQ2M',
      'TP-7KQ2M90',
      'XX-7KQ2M9',
      'TP-7KQ2MO',
      'TP-7KQ2M1',
      '',
      "TP-7KQ2M9'; drop",
    ]) {
      expect(normalizeReference(bad)).toBeNull();
    }
  });
});

describe('temporary passwords', () => {
  it('are 14 chars, unambiguous, with an upper-case letter, a lower-case letter and a digit', () => {
    for (let i = 0; i < 300; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(14);
      expect(p).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]+$/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/\d/);
    }
  });
  it('differ every time', () => {
    expect(new Set(Array.from({ length: 200 }, () => generateTemporaryPassword())).size).toBe(200);
  });
  it('honours a custom length', () => {
    expect(generateTemporaryPassword(20)).toHaveLength(20);
  });
});

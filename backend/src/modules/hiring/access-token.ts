import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ACCESS_TOKEN_BYTES, ACCESS_TOKEN_PATTERN } from './constants.js';

/** A fresh access token (shown to the applicant once) and the hash that is stored. */
export function generateAccessToken(): { token: string; hash: string } {
  const token = randomBytes(ACCESS_TOKEN_BYTES).toString('base64url');
  return { token, hash: hashAccessToken(token) };
}

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Cheap shape check before touching the database. */
export function looksLikeAccessToken(token: string | undefined): token is string {
  return typeof token === 'string' && ACCESS_TOKEN_PATTERN.test(token);
}

export function hashesEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

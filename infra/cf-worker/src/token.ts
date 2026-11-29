/**
 * The playback path token, Worker side (Web Crypto). Mirrors backend/src/modules/library/playback-token.ts rule for
 * rule; both are run against infra/cf-worker/test/vectors.json.
 *
 *   token = <expEpochSec>.<sig>          sig = base64url(HMAC_SHA256(secret, "<videoId>.<exp>")), no padding
 *   path  = /p/<videoId>/<token>/<rest>
 */

export const VIDEO_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_RE = /^([1-9][0-9]{0,11})\.([A-Za-z0-9_-]{43})$/;
/** Segments of [A-Za-z0-9._-], none starting with a dot (so no `.`, `..`, `.public`). */
const REST_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

export type TokenVerdict = 'ok' | 'malformed' | 'expired' | 'bad_signature';

const enc = new TextEncoder();

function base64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64url(b: Uint8Array): string {
  let bin = '';
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Checks a token for a video against every accepted secret (current, then the previous one while rotating). The
 * comparison is `crypto.subtle.verify`, which is constant time; every secret is always checked. The signature is
 * judged BEFORE the expiry.
 */
export async function verifyPlaybackToken(input: {
  secrets: readonly string[];
  videoId: string;
  token: string;
  nowSec: number;
}): Promise<TokenVerdict> {
  const m = TOKEN_RE.exec(input.token);
  if (!m || !VIDEO_ID_RE.test(input.videoId)) return 'malformed';
  const exp = m[1]!;
  const sig = m[2]!;
  const given = base64urlToBytes(sig);
  if (given.length !== 32) return 'malformed';
  // base64url has spare bits in the last char: refuse a non-canonical spelling of a valid signature.
  if (bytesToBase64url(given) !== sig) return 'bad_signature';
  const data = enc.encode(`${input.videoId}.${exp}`);
  const results = await Promise.all(
    input.secrets.map(async (secret) => {
      const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      return crypto.subtle.verify('HMAC', key, given, data);
    }),
  );
  if (!results.some(Boolean)) return 'bad_signature';
  return Number(exp) > input.nowSec ? 'ok' : 'expired';
}

export interface ParsedPlaybackPath {
  videoId: string;
  token: string;
  rest: string;
}

/** Splits `/p/<videoId>/<token>/<rest>`; null for anything that is not exactly that shape (or has an unsafe rest). */
export function parsePlaybackPath(pathname: string): ParsedPlaybackPath | null {
  const parts = pathname.split('/');
  if (parts.length < 5 || parts[0] !== '' || parts[1] !== 'p') return null;
  const videoId = parts[2]!;
  const token = parts[3]!;
  const rest = parts.slice(4).join('/');
  if (!VIDEO_ID_RE.test(videoId) || !TOKEN_RE.test(token) || !REST_RE.test(rest)) return null;
  return { videoId, token, rest };
}

/** `/v/<videoId>/<rest>` (free videos and posters, no token). */
export function parsePublicPath(pathname: string): { videoId: string; rest: string } | null {
  const parts = pathname.split('/');
  if (parts.length < 4 || parts[0] !== '' || parts[1] !== 'v') return null;
  const videoId = parts[2]!;
  const rest = parts.slice(3).join('/');
  if (!VIDEO_ID_RE.test(videoId) || !REST_RE.test(rest)) return null;
  return { videoId, rest };
}

export const tokenExp = (token: string): number => Number(token.split('.')[0]);

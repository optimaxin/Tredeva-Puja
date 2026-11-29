import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The playback path token (docs/PHASE8_CONTRACT.md, decision 9): ONE pure signer/verifier, no Nest, no I/O.
 *
 *   token = <expEpochSec>.<sig>          sig = base64url(HMAC_SHA256(secret, "<videoId>.<exp>")), no padding
 *   path  = /p/<videoId>/<token>/<rest>  (rest = master.m3u8, v720/index.m3u8, v720/seg_00001.ts, ...)
 *
 * The Cloudflare Worker (infra/cf-worker/src/token.ts) implements the same rules with Web Crypto. Both packages run
 * the SAME vectors (infra/cf-worker/test/vectors.json), so a change here that is not mirrored there fails a test.
 */

export const VIDEO_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXP_RE = /^[1-9][0-9]{0,11}$/;
const SIG_RE = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_RE = /^([1-9][0-9]{0,11})\.([A-Za-z0-9_-]{43})$/;
/** A path below the video: segments of [A-Za-z0-9._-], none starting with a dot (so no `.`, `..`, `.public`). */
const REST_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

export type TokenVerdict = 'ok' | 'malformed' | 'expired' | 'bad_signature';

const mac = (secret: string, videoId: string, exp: string): Buffer =>
  createHmac('sha256', secret).update(`${videoId}.${exp}`).digest();

/** `<exp>.<sig>` for a video. `exp` is whole epoch seconds. */
export function signPlaybackToken(secret: string, videoId: string, exp: number): string {
  if (!VIDEO_ID_RE.test(videoId)) throw new Error('videoId must be a lower-case uuid');
  if (!Number.isSafeInteger(exp) || !EXP_RE.test(String(exp))) {
    throw new Error('exp must be a positive integer of at most 12 digits');
  }
  return `${exp}.${mac(secret, videoId, String(exp)).toString('base64url')}`;
}

/**
 * Checks a token for a video against every accepted secret (current first, then the previous one during rotation).
 * The signature is compared in constant time and is checked BEFORE the expiry, so an attacker learns nothing about
 * a token they could not have forged.
 */
export function verifyPlaybackToken(input: {
  secrets: readonly string[];
  videoId: string;
  token: string;
  nowSec: number;
}): TokenVerdict {
  const m = TOKEN_RE.exec(input.token);
  if (!m || !VIDEO_ID_RE.test(input.videoId)) return 'malformed';
  const [, exp, sig] = m as unknown as [string, string, string];
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== 32) return 'malformed';
  // base64url has spare bits in the last char: refuse a non-canonical spelling of a valid signature.
  if (given.toString('base64url') !== sig) return 'bad_signature';
  let match = false;
  // No early exit: every secret is always checked.
  for (const secret of input.secrets) {
    if (timingSafeEqual(mac(secret, input.videoId, exp), given)) match = true;
  }
  if (!match) return 'bad_signature';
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
  // ['', 'p', videoId, token, ...rest]
  if (parts.length < 5 || parts[0] !== '' || parts[1] !== 'p') return null;
  const videoId = parts[2]!;
  const token = parts[3]!;
  const rest = parts.slice(4).join('/');
  if (!VIDEO_ID_RE.test(videoId) || !TOKEN_RE.test(token) || !REST_RE.test(rest)) return null;
  return { videoId, token, rest };
}

export const isSafeRest = (rest: string): boolean => REST_RE.test(rest);
export const isVideoId = (v: string): boolean => VIDEO_ID_RE.test(v);
export const isExp = (v: string): boolean => EXP_RE.test(v);
export const isSig = (v: string): boolean => SIG_RE.test(v);

/** The URL path a premium playback response points at. */
export const buildPlaybackPath = (videoId: string, token: string, rest = 'master.m3u8'): string =>
  `/p/${videoId}/${token}/${rest}`;

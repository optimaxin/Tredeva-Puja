import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import type { Env } from '../../../config/env.schema.js';
import type { StreamGrant, StreamGrantRequest, StreamProvider } from './stream-provider.js';

export const STREAM_CONFIG = Symbol('STREAM_CONFIG');
export const STREAM_ADMIN = Symbol('STREAM_ADMIN');

export interface StreamConfig {
  /** True only when LIBRARY_STREAM_ENABLED and the three signing values are all present. */
  enabled: boolean;
  customerCode: string | null;
  keyId: string | null;
  /** The signing key PEM (decoded from base64). Server only. */
  privateKeyPem: string | null;
  ttlSeconds: number;
  accountId: string | null;
  apiToken: string | null;
  allowedOrigins: string[];
}

export function streamConfigFromEnv(env: Env): StreamConfig {
  const pem = env.CF_STREAM_PRIVATE_KEY
    ? Buffer.from(env.CF_STREAM_PRIVATE_KEY, 'base64').toString('utf8')
    : null;
  return {
    enabled: Boolean(
      env.LIBRARY_STREAM_ENABLED && env.CF_STREAM_CUSTOMER_CODE && env.CF_STREAM_KEY_ID && pem,
    ),
    customerCode: env.CF_STREAM_CUSTOMER_CODE ?? null,
    keyId: env.CF_STREAM_KEY_ID ?? null,
    privateKeyPem: pem,
    ttlSeconds: env.LIBRARY_STREAM_TOKEN_TTL_SECONDS,
    accountId: env.CF_STREAM_ACCOUNT_ID ?? null,
    apiToken: env.CF_STREAM_API_TOKEN ?? null,
    allowedOrigins: env.CF_STREAM_ALLOWED_ORIGINS,
  };
}

const b64u = (v: string | Buffer): string => Buffer.from(v).toString('base64url');

/**
 * A Cloudflare Stream signed-URL token: an RS256 JWT `{sub: <video uid>, kid, exp, nbf}` signed with the account's
 * signing key. UNVERIFIED against a real Stream account (shape follows Cloudflare's "signed URLs" documentation).
 */
export function signStreamToken(input: {
  uid: string;
  keyId: string;
  key: KeyObject | string;
  nowSec: number;
  ttlSeconds: number;
}): { token: string; expSec: number } {
  const expSec = input.nowSec + input.ttlSeconds;
  const header = b64u(JSON.stringify({ alg: 'RS256', kid: input.keyId }));
  // nbf a minute back so a small clock difference with Cloudflare never rejects a fresh token.
  const payload = b64u(
    JSON.stringify({ sub: input.uid, kid: input.keyId, exp: expSec, nbf: input.nowSec - 60 }),
  );
  const signature = createSign('RSA-SHA256')
    .update(`${header}.${payload}`)
    .sign(typeof input.key === 'string' ? createPrivateKey(input.key) : input.key);
  return { token: `${header}.${payload}.${b64u(signature)}`, expSec };
}

/** Premium videos that an admin linked to a Stream uid. Entitlement is checked by the caller, per user, on every grant. */
export class CloudflareStreamProvider implements StreamProvider {
  readonly id = 'cloudflare-stream' as const;
  private readonly key: KeyObject | null;

  constructor(private readonly cfg: StreamConfig) {
    this.key = cfg.enabled && cfg.privateKeyPem ? createPrivateKey(cfg.privateKeyPem) : null;
  }

  canServe(video: { access: string; streamUid: string | null }): boolean {
    return this.cfg.enabled && video.access === 'premium' && video.streamUid !== null;
  }

  grant({ video, nowMs }: StreamGrantRequest): StreamGrant {
    if (!this.key || !video.streamUid) throw new Error('Cloudflare Stream provider cannot serve this video');
    const { token, expSec } = signStreamToken({
      uid: video.streamUid,
      keyId: this.cfg.keyId!,
      key: this.key,
      nowSec: Math.floor(nowMs / 1000),
      ttlSeconds: this.cfg.ttlSeconds,
    });
    return {
      provider: 'cloudflare-stream',
      // With a signed token the token replaces the uid in the path.
      hlsUrl: `https://customer-${this.cfg.customerCode}.cloudflarestream.com/${token}/manifest/video.m3u8`,
      expiresAt: new Date(expSec * 1000),
      token,
    };
  }
}

/** Locks a Stream video to signed URLs and to our domains (the video's `requireSignedURLs` / `allowedOrigins`). */
export interface StreamAdmin {
  isConfigured(): boolean;
  lockVideo(uid: string): Promise<void>;
}

export class CloudflareStreamAdmin implements StreamAdmin {
  constructor(
    private readonly cfg: StreamConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return this.cfg.enabled && this.cfg.accountId !== null && this.cfg.apiToken !== null;
  }

  /** Throws a generic Error (never containing the token or the response body) when Cloudflare does not accept it. */
  async lockVideo(uid: string): Promise<void> {
    if (!this.isConfigured()) throw new Error('stream admin not configured');
    const res = await this.fetchFn(
      `https://api.cloudflare.com/client/v4/accounts/${this.cfg.accountId}/stream/${uid}`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.cfg.apiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          requireSignedURLs: true,
          allowedOrigins: this.cfg.allowedOrigins,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) throw new Error(`stream lock failed with HTTP ${res.status}`);
  }
}

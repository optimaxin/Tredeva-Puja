import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ADMIN, META, createLibraryKit, seedPublished, userNamed, type LibraryKit } from '../testing/kit.js';
import {
  CloudflareStreamAdmin,
  CloudflareStreamProvider,
  signStreamToken,
  streamConfigFromEnv,
  type StreamConfig,
} from './cloudflare-stream.js';
import { validateEnv } from '../../../config/env.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const UID = 'a'.repeat(32);
const UID2 = 'b'.repeat(32);
const CONFIG: StreamConfig = {
  enabled: true,
  customerCode: 'abcdefgh12345678',
  keyId: 'key-id-1234',
  privateKeyPem: privateKey,
  ttlSeconds: 3600,
  accountId: 'c'.repeat(32),
  apiToken: 'cf-api-token',
  allowedOrigins: ['tredevapuja.com'],
};
const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;
const jwt = (token: string) => {
  const [h, p, s] = token.split('.') as [string, string, string];
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString()),
    payload: JSON.parse(Buffer.from(p, 'base64url').toString()),
    verify: () =>
      createVerify('RSA-SHA256').update(`${h}.${p}`).verify(createPublicKey(publicKey), Buffer.from(s, 'base64url')),
  };
};

describe('signStreamToken', () => {
  it('signs an RS256 JWT with sub, kid, exp and nbf that verifies with the public key', () => {
    const { token, expSec } = signStreamToken({ uid: UID, keyId: 'k', key: privateKey, nowSec: 1_000_000, ttlSeconds: 600 });
    const j = jwt(token);
    expect(j.header).toEqual({ alg: 'RS256', kid: 'k' });
    expect(j.payload).toEqual({ sub: UID, kid: 'k', exp: 1_000_600, nbf: 999_940 });
    expect(expSec).toBe(1_000_600);
    expect(j.verify()).toBe(true);
  });
});

describe('streamConfigFromEnv', () => {
  const base = { APP_ENV: 'dev', NODE_ENV: 'test' } as Record<string, string>;
  it('is off by default', () => {
    expect(streamConfigFromEnv(validateEnv(base)).enabled).toBe(false);
  });
  it('refuses to boot with the flag on and no key', () => {
    expect(() => validateEnv({ ...base, LIBRARY_STREAM_ENABLED: 'true' })).toThrow();
  });
  it('is enabled with the flag and the three values', () => {
    const env = validateEnv({
      ...base,
      LIBRARY_STREAM_ENABLED: 'true',
      CF_STREAM_CUSTOMER_CODE: 'abcdefgh12345678',
      CF_STREAM_KEY_ID: 'key-id-1234',
      CF_STREAM_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
    });
    const c = streamConfigFromEnv(env);
    expect(c.enabled).toBe(true);
    expect(c.privateKeyPem).toBe(privateKey);
    expect(c.ttlSeconds).toBe(3600);
  });
});

describe('CloudflareStreamProvider', () => {
  const p = new CloudflareStreamProvider(CONFIG);
  it('serves only premium videos with a linked uid, and only when enabled', () => {
    expect(p.canServe({ access: 'premium', streamUid: UID })).toBe(true);
    expect(p.canServe({ access: 'premium', streamUid: null })).toBe(false);
    expect(p.canServe({ access: 'free', streamUid: UID })).toBe(false);
    expect(new CloudflareStreamProvider({ ...CONFIG, enabled: false }).canServe({ access: 'premium', streamUid: UID })).toBe(false);
  });
  it('builds the signed manifest URL with the token in the path', () => {
    const g = p.grant({ video: { id: 'x', access: 'premium', streamUid: UID }, nowMs: 2_000_000_000 });
    expect(g.hlsUrl).toBe(`https://customer-abcdefgh12345678.cloudflarestream.com/${g.token}/manifest/video.m3u8`);
    expect(g.expiresAt?.getTime()).toBe(2_000_000_000 + 3600 * 1000);
    expect(jwt(g.token!).payload.sub).toBe(UID);
  });
});

describe('CloudflareStreamAdmin', () => {
  it('posts requireSignedURLs and allowedOrigins with the bearer token', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
    await new CloudflareStreamAdmin(CONFIG, fetchFn).lockVideo(UID);
    expect(calls[0]!.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${'c'.repeat(32)}/stream/${UID}`);
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ requireSignedURLs: true, allowedOrigins: ['tredevapuja.com'] });
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer cf-api-token');
  });
  it('throws without leaking the token when Cloudflare refuses', async () => {
    const fetchFn = (() => Promise.resolve(new Response('nope', { status: 403 }))) as unknown as typeof fetch;
    const err = await new CloudflareStreamAdmin(CONFIG, fetchFn).lockVideo(UID).catch((e: Error) => e);
    expect((err as Error).message).toBe('stream lock failed with HTTP 403');
    expect((err as Error).message).not.toContain('cf-api-token');
  });
  it('is not configured without account id and token', () => {
    expect(new CloudflareStreamAdmin({ ...CONFIG, apiToken: null }).isConfigured()).toBe(false);
  });
});

describe('viewer playback with Cloudflare Stream', () => {
  let k: LibraryKit;
  const premiumUser = userNamed(1);
  const freeUser = userNamed(2);
  const setup = (config: StreamConfig = CONFIG) => {
    k = createLibraryKit({}, { config });
    k.entitlement.premium.add(premiumUser.id);
    return seedPublished(k, 'maha', { access: 'premium', streamUid: UID });
  };

  it('premium + entitled: a Stream token, provider flagged, expiry set', async () => {
    setup();
    const r = await k.viewer.playback('maha', premiumUser);
    expect(r.provider).toBe('cloudflare-stream');
    expect(r.stream?.token).toBeTruthy();
    expect(r.hlsUrl).toContain('cloudflarestream.com');
    expect(r.expiresAt).toBe(new Date(k.time.now.getTime() + 3600_000).toISOString());
  });
  it('the entitlement is still checked per user: 402 without premium, 401 anonymous', async () => {
    setup();
    await expect(k.viewer.playback('maha', freeUser)).rejects.toSatisfy((e) => code(e) === 'PREMIUM_REQUIRED');
    await expect(k.viewer.playback('maha', null)).rejects.toSatisfy((e) => code(e) === 'UNAUTHENTICATED');
  });
  it('a premium video without a linked uid, or with Stream off, stays on the R2 path', async () => {
    setup();
    seedPublished(k, 'plain', { access: 'premium' });
    expect((await k.viewer.playback('plain', premiumUser)).provider).toBe('r2');
    const off = createLibraryKit({}, { config: { ...CONFIG, enabled: false } });
    off.entitlement.premium.add(premiumUser.id);
    seedPublished(off, 'maha2', { access: 'premium', streamUid: UID2 });
    const r = await off.viewer.playback('maha2', premiumUser);
    expect(r.provider).toBe('r2');
    expect(r.stream).toBeNull();
  });
  it('a free video is never served from Stream', async () => {
    setup();
    seedPublished(k, 'free-one', { access: 'free', streamUid: UID2 });
    const r = await k.viewer.playback('free-one', null);
    expect(r.provider).toBe('r2');
    expect(r.expiresAt).toBeNull();
  });
  it('stream-token mints a fresh token per call after the clock moves', async () => {
    setup();
    const a = await k.viewer.streamToken('maha', premiumUser);
    k.time.now = new Date(k.time.now.getTime() + 1000);
    const b = await k.viewer.streamToken('maha', premiumUser);
    expect(a.token).not.toBe(b.token);
    expect(b.provider).toBe('cloudflare-stream');
  });
  it('stream-token: 402 without the entitlement, 404 STREAM_NOT_AVAILABLE when not on Stream', async () => {
    setup();
    await expect(k.viewer.streamToken('maha', freeUser)).rejects.toSatisfy((e) => code(e) === 'PREMIUM_REQUIRED');
    seedPublished(k, 'plain', { access: 'premium' });
    await expect(k.viewer.streamToken('plain', premiumUser)).rejects.toSatisfy((e) => code(e) === 'STREAM_NOT_AVAILABLE');
  });
});

describe('admin linkStream', () => {
  const setup = () => {
    const k = createLibraryKit({}, { config: CONFIG });
    const v = seedPublished(k, 'maha', { access: 'premium' });
    return { k, v };
  };
  it('locks the Stream video first, then links, with an audit row and no uid in the response', async () => {
    const { k, v } = setup();
    const r = await k.admin.linkStream(ADMIN, v.id, UID, META);
    expect(k.streamAdmin.locked).toEqual([UID]);
    expect(r.streamLinked).toBe(true);
    expect(JSON.stringify(r)).not.toContain(UID);
    expect(k.repo.audits.some((a) => a.action === 'library.video.stream.link')).toBe(true);
  });
  it('does not link when the lock fails (502) or the admin API is not configured (503)', async () => {
    const { k, v } = setup();
    k.streamAdmin.fail = true;
    await expect(k.admin.linkStream(ADMIN, v.id, UID, META)).rejects.toSatisfy((e) => code(e) === 'STREAM_LOCK_FAILED');
    k.streamAdmin.fail = false;
    k.streamAdmin.configured = false;
    await expect(k.admin.linkStream(ADMIN, v.id, UID, META)).rejects.toSatisfy((e) => code(e) === 'STREAM_NOT_CONFIGURED');
    expect((await k.admin.get(v.id)).streamLinked).toBe(false);
  });
  it('409 when another video has the uid; unlink needs no Stream call', async () => {
    const { k, v } = setup();
    const other = seedPublished(k, 'other', { access: 'premium' });
    await k.admin.linkStream(ADMIN, v.id, UID, META);
    await expect(k.admin.linkStream(ADMIN, other.id, UID, META)).rejects.toSatisfy((e) => code(e) === 'STREAM_UID_TAKEN');
    k.streamAdmin.configured = false;
    expect((await k.admin.linkStream(ADMIN, v.id, null, META)).streamLinked).toBe(false);
  });
});

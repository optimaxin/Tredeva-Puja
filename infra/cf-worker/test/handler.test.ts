import { describe, expect, it } from 'vitest';
import {
  handleRequest,
  parseRange,
  type Bucket,
  type BucketObject,
  type BucketObjectBody,
  type BucketRange,
  type EdgeCache,
  type WorkerEnv,
} from '../src/handler.js';

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const PREVIOUS = 'previous-secret-0123456789abcdef0123456789ab';
const VIDEO_A = '11111111-1111-4111-8111-111111111111';
const VIDEO_B = '22222222-2222-4222-8222-222222222222';
// from vectors.json (signed with openssl)
const TOKEN_A = '1893456000.onlCu_2I8WPETqP0m1larHKOyNaGEeUM89w2lkk19WE';
const TOKEN_A_PREV = '1893456000.DA2Qgq_2U6qLvJ8MnFFLwdfor2paJ9HOJohfm0KhbRk';
const TOKEN_A_EXPIRED = '1700000000.wJAOMw1u6I5x0QKztVU25aDrruGIp4-5x7U-xvY2Ik0';
const NOW = 1_800_000_000;

class FakeBucket implements Bucket {
  readonly objects = new Map<string, { data: Uint8Array; contentType?: string }>();
  readonly gets: string[] = [];
  readonly heads: string[] = [];
  put(key: string, text: string, contentType?: string) {
    this.objects.set(key, { data: new TextEncoder().encode(text), contentType });
  }
  private meta(key: string): BucketObject | null {
    const o = this.objects.get(key);
    if (!o) return null;
    return {
      size: o.data.length,
      httpEtag: `"etag-${key.length}"`,
      writeHttpMetadata: (h) => {
        if (o.contentType) h.set('Content-Type', o.contentType);
      },
    };
  }
  head(key: string) {
    this.heads.push(key);
    return Promise.resolve(this.meta(key));
  }
  get(key: string, options?: { range?: BucketRange; onlyIf?: Headers }) {
    this.gets.push(key);
    const m = this.meta(key);
    const o = this.objects.get(key);
    if (!m || !o) return Promise.resolve(null);
    if (options?.onlyIf?.get('If-None-Match') === m.httpEtag) return Promise.resolve(m);
    let data = o.data;
    const r = options?.range;
    if (r) {
      if ('suffix' in r) data = data.slice(Math.max(0, data.length - r.suffix));
      else {
        const off = r.offset ?? 0;
        if (off >= data.length) return Promise.reject(new Error('range not satisfiable'));
        data = data.slice(off, r.length !== undefined ? off + r.length : undefined);
      }
    }
    const body = new Response(new Uint8Array(data)).body!;
    const withBody: BucketObjectBody = { ...m, body };
    return Promise.resolve(withBody);
  }
}

class FakeCache implements EdgeCache {
  readonly store = new Map<string, Response>();
  match(req: Request) {
    return Promise.resolve(this.store.get(req.url)?.clone());
  }
  put(req: Request, res: Response) {
    this.store.set(req.url, res);
    return Promise.resolve();
  }
}

function setup(extra: Partial<WorkerEnv> = {}) {
  const bucket = new FakeBucket();
  bucket.put(`library/${VIDEO_A}/master.m3u8`, '#EXTM3U\nv720/index.m3u8\n', 'binary/octet-stream');
  bucket.put(`library/${VIDEO_A}/v720/seg_00000.ts`, '0123456789', 'application/octet-stream');
  bucket.put(`library/${VIDEO_A}/poster-abcd1234.jpg`, 'JPEGDATA', 'image/jpeg');
  bucket.put(`library/${VIDEO_A}/.public`, '');
  bucket.put(`library/${VIDEO_B}/master.m3u8`, '#EXTM3U\n');
  bucket.put(`library/${VIDEO_B}/v720/seg_00000.ts`, 'secret-b');
  const env: WorkerEnv = {
    LIBRARY_BUCKET: bucket,
    SIGNING_SECRET: SECRET,
    ALLOWED_ORIGINS: 'https://site.test',
    ...extra,
  };
  const cache = new FakeCache();
  const deps = { nowSec: () => NOW, cache };
  const call = (path: string, init: RequestInit = {}) =>
    handleRequest(new Request(`https://cdn.test${path}`, init), env, deps);
  return { bucket, env, cache, call };
}

const premium = (video: string, token: string, rest: string) => `/p/${video}/${token}/${rest}`;

describe('parseRange', () => {
  it('parses the single-range forms and ignores the rest', () => {
    expect(parseRange('bytes=0-9')).toEqual({ offset: 0, length: 10 });
    expect(parseRange('bytes=5-')).toEqual({ offset: 5 });
    expect(parseRange('bytes=-4')).toEqual({ suffix: 4 });
    expect(parseRange('bytes=0-1,5-6')).toBe('ignore');
    expect(parseRange('bytes=9-2')).toBe('ignore');
    expect(parseRange('items=0-1')).toBe('ignore');
    expect(parseRange('bytes=-')).toBe('ignore');
    expect(parseRange(null)).toBe('ignore');
  });
});

describe('premium path /p/<video>/<token>/<rest>', () => {
  it('serves the playlist with the right type and private caching', async () => {
    const { call } = setup();
    const res = await call(premium(VIDEO_A, TOKEN_A, 'master.m3u8'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=30');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await res.text()).toContain('#EXTM3U');
  });

  it('serves segments as video/mp2t, private, never public or immutable', async () => {
    const { call } = setup();
    const res = await call(premium(VIDEO_A, TOKEN_A, 'v720/seg_00000.ts'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('video/mp2t');
    expect(res.headers.get('Cache-Control')).toMatch(/^private, max-age=\d+$/);
    expect(res.headers.get('Cache-Control')).not.toMatch(/public|immutable/);
    expect(await res.text()).toBe('0123456789');
  });

  it('rejects an expired token, a tampered token and another video with the same 403', async () => {
    const { call, bucket } = setup();
    const expired = await call(premium(VIDEO_A, TOKEN_A_EXPIRED, 'master.m3u8'));
    const tampered = await call(premium(VIDEO_A, TOKEN_A.replace('1893456000', '1893456001'), 'master.m3u8'));
    const otherVideo = await call(premium(VIDEO_B, TOKEN_A, 'master.m3u8'));
    for (const r of [expired, tampered, otherVideo]) {
      expect(r.status).toBe(403);
      expect(r.headers.get('Cache-Control')).toBe('no-store');
      expect(await r.text()).toBe('forbidden');
    }
    expect(bucket.gets).toEqual([]); // nothing is read from R2 for a rejected token
  });

  it('accepts the previous secret only while it is configured', async () => {
    const withPrev = setup({ SIGNING_SECRET_PREVIOUS: PREVIOUS });
    expect((await withPrev.call(premium(VIDEO_A, TOKEN_A_PREV, 'master.m3u8'))).status).toBe(200);
    expect((await withPrev.call(premium(VIDEO_A, TOKEN_A, 'master.m3u8'))).status).toBe(200);
    const without = setup();
    expect((await without.call(premium(VIDEO_A, TOKEN_A_PREV, 'master.m3u8'))).status).toBe(403);
  });

  it('is 404 for a path that is not the exact shape, and for traversal attempts', async () => {
    const { call } = setup();
    for (const p of [
      `/p/${VIDEO_A}/${TOKEN_A}/`,
      `/p/${VIDEO_A}/${TOKEN_A}/../${VIDEO_B}/master.m3u8`,
      `/p/${VIDEO_A}/${TOKEN_A}/.public`,
      `/p/${VIDEO_A}/${TOKEN_A}/%2e%2e/master.m3u8`,
      '/p/nope/x/master.m3u8',
      '/',
      '/q/anything',
    ]) {
      expect((await call(p)).status).toBe(404);
    }
  });

  it('answers 404 for a valid token on a missing object', async () => {
    const { call } = setup();
    expect((await call(premium(VIDEO_A, TOKEN_A, 'v1080/index.m3u8'))).status).toBe(404);
  });

  it('serves byte ranges as 206 with Content-Range', async () => {
    const { call } = setup();
    const path = premium(VIDEO_A, TOKEN_A, 'v720/seg_00000.ts');
    const mid = await call(path, { headers: { Range: 'bytes=2-5' } });
    expect(mid.status).toBe(206);
    expect(mid.headers.get('Content-Range')).toBe('bytes 2-5/10');
    expect(mid.headers.get('Content-Length')).toBe('4');
    expect(await mid.text()).toBe('2345');
    const open = await call(path, { headers: { Range: 'bytes=7-' } });
    expect(open.headers.get('Content-Range')).toBe('bytes 7-9/10');
    expect(await open.text()).toBe('789');
    const suffix = await call(path, { headers: { Range: 'bytes=-3' } });
    expect(suffix.headers.get('Content-Range')).toBe('bytes 7-9/10');
    const clamped = await call(path, { headers: { Range: 'bytes=8-999' } });
    expect(clamped.headers.get('Content-Range')).toBe('bytes 8-9/10');
    expect(await clamped.text()).toBe('89');
  });

  it('answers 416 for a range past the end, and ignores a junk range', async () => {
    const { call } = setup();
    const path = premium(VIDEO_A, TOKEN_A, 'v720/seg_00000.ts');
    const past = await call(path, { headers: { Range: 'bytes=50-60' } });
    expect(past.status).toBe(416);
    expect(past.headers.get('Content-Range')).toBe('bytes */10');
    const junk = await call(path, { headers: { Range: 'bytes=0-1,4-5' } });
    expect(junk.status).toBe(200);
    expect(await junk.text()).toBe('0123456789');
  });

  it('answers HEAD without a body and 304 for a matching If-None-Match', async () => {
    const { call } = setup();
    const path = premium(VIDEO_A, TOKEN_A, 'v720/seg_00000.ts');
    const head = await call(path, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(await head.text()).toBe('');
    const etag = head.headers.get('ETag')!;
    const cond = await call(path, { headers: { 'If-None-Match': etag } });
    expect(cond.status).toBe(304);
  });

  it('rejects other methods and answers the CORS preflight for the site origin only', async () => {
    const { call } = setup();
    expect((await call(premium(VIDEO_A, TOKEN_A, 'master.m3u8'), { method: 'POST' })).status).toBe(405);
    const pre = await call(premium(VIDEO_A, TOKEN_A, 'master.m3u8'), {
      method: 'OPTIONS',
      headers: { Origin: 'https://site.test' },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('https://site.test');
    const evil = await call(premium(VIDEO_A, TOKEN_A, 'master.m3u8'), {
      headers: { Origin: 'https://evil.test' },
    });
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(evil.headers.get('Vary')).toContain('Origin');
  });
});

describe('public path /v/<video>/<rest> (free videos and posters)', () => {
  it('serves a free video (with the marker): immutable segments, short-lived playlists', async () => {
    const { call } = setup();
    const seg = await call(`/v/${VIDEO_A}/v720/seg_00000.ts`);
    expect(seg.status).toBe(200);
    expect(seg.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    const pl = await call(`/v/${VIDEO_A}/master.m3u8`);
    expect(pl.headers.get('Cache-Control')).toBe('public, max-age=60');
  });

  it('does NOT serve a video without the marker (premium or unpublished), even though the id is known', async () => {
    const { call } = setup();
    expect((await call(`/v/${VIDEO_B}/master.m3u8`)).status).toBe(404);
    expect((await call(`/v/${VIDEO_B}/v720/seg_00000.ts`)).status).toBe(404);
  });

  it('serves posters of any video, and nothing named like a poster below a folder', async () => {
    const { call, bucket } = setup();
    bucket.put(`library/${VIDEO_B}/poster-ffff0000.png`, 'PNGDATA', 'image/png');
    const res = await call(`/v/${VIDEO_B}/poster-ffff0000.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect((await call(`/v/${VIDEO_B}/v720/poster-x.ts`)).status).toBe(404);
  });

  it('does not expose the marker object itself', async () => {
    const { call } = setup();
    expect((await call(`/v/${VIDEO_A}/.public`)).status).toBe(404);
  });

  it('fills the edge cache for whole free segments, then skips R2 and the marker check', async () => {
    const { call, bucket, cache } = setup();
    await call(`/v/${VIDEO_A}/v720/seg_00000.ts`);
    expect(cache.store.size).toBe(1);
    expect([...cache.store.values()][0]!.headers.get('Cache-Control')).toBe('public, max-age=3600');
    const gets = bucket.gets.length;
    const heads = bucket.heads.length;
    const again = await call(`/v/${VIDEO_A}/v720/seg_00000.ts`);
    expect(again.status).toBe(200);
    expect(bucket.gets.length).toBe(gets);
    expect(bucket.heads.length).toBe(heads);
  });

  it('never caches range requests or playlists at the edge', async () => {
    const { call, cache } = setup();
    await call(`/v/${VIDEO_A}/v720/seg_00000.ts`, { headers: { Range: 'bytes=0-3' } });
    await call(`/v/${VIDEO_A}/master.m3u8`);
    expect(cache.store.size).toBe(0);
  });
});

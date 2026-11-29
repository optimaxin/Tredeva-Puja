import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { R2LibraryStorage } from './r2-library-storage.js';

const ACCOUNT = 'a'.repeat(32);
const NOW = new Date('2026-11-29T10:20:30.000Z');
type Call = { url: string; init: RequestInit };

function make(responder: (c: Call) => Response) {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    const c = { url, init };
    calls.push(c);
    return Promise.resolve(responder(c));
  }) as unknown as typeof fetch;
  return {
    calls,
    storage: new R2LibraryStorage(ACCOUNT, 'AK', 'SK', 'my-bucket', fetchImpl, () => NOW),
  };
}
const header = (c: Call, name: string) => (c.init.headers as Record<string, string>)[name];

describe('R2LibraryStorage (mocked fetch)', () => {
  it('presigns a PUT for one key with content-type pinned and a 1 h expiry, host = account endpoint', () => {
    const { storage } = make(() => new Response());
    const p = storage.presignUpload('library-src/abc/source.mp4', 'video/mp4', 3600);
    const url = new URL(p.url);
    expect(url.host).toBe(`${ACCOUNT}.r2.cloudflarestorage.com`);
    expect(url.pathname).toBe('/my-bucket/library-src/abc/source.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261129T102030Z');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('AK/20261129/auto/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(p).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'video/mp4' } });
    expect(p.expiresAt.toISOString()).toBe('2026-11-29T11:20:30.000Z');
    expect(p.url).not.toContain('SK');
  });

  it('HEAD returns size and type, null on 404, and fails closed on anything else', async () => {
    const ok = make(
      () =>
        new Response(null, {
          status: 200,
          headers: { 'content-length': '1234', 'content-type': 'video/mp4' },
        }),
    );
    expect(await ok.storage.head('k/x.mp4')).toEqual({ sizeBytes: 1234, contentType: 'video/mp4' });
    expect(ok.calls[0]!.init.method).toBe('HEAD');
    expect(header(ok.calls[0]!, 'Authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AK\/20261129\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(await make(() => new Response(null, { status: 404 })).storage.head('k')).toBeNull();
    await expect(
      make(() => new Response(null, { status: 500 })).storage.head('k'),
    ).rejects.toMatchObject({ response: { code: 'STORAGE_UNAVAILABLE' } });
  });

  it('PUT sends content type and cache control as signed headers and the body bytes', async () => {
    const m = make(() => new Response(null, { status: 200 }));
    await m.storage.put(
      'library/v/master.m3u8',
      Buffer.from('#EXTM3U'),
      'application/vnd.apple.mpegurl',
      'public, max-age=60',
    );
    const c = m.calls[0]!;
    expect(c.url).toBe(
      `https://${ACCOUNT}.r2.cloudflarestorage.com/my-bucket/library/v/master.m3u8`,
    );
    expect(header(c, 'content-type')).toBe('application/vnd.apple.mpegurl');
    expect(header(c, 'cache-control')).toBe('public, max-age=60');
    expect(header(c, 'Authorization')).toContain(
      'SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date',
    );
    expect(Buffer.from(c.init.body as Uint8Array).toString()).toBe('#EXTM3U');
    await expect(
      make(() => new Response(null, { status: 403 })).storage.put('k', Buffer.alloc(1), 'x', 'y'),
    ).rejects.toBeDefined();
  });

  it('DELETE is best effort (404 and network errors are swallowed)', async () => {
    const m = make(() => new Response(null, { status: 404 }));
    await expect(m.storage.remove('k')).resolves.toBeUndefined();
    const failing = new R2LibraryStorage(
      ACCOUNT,
      'AK',
      'SK',
      'b',
      () => Promise.reject(new Error('net')),
      () => NOW,
    );
    await expect(failing.remove('k')).resolves.toBeUndefined();
  });

  it('LIST follows continuation tokens, sorts the signed query, and decodes XML entities', async () => {
    let n = 0;
    const m = make(
      () =>
        new Response(
          n++ === 0
            ? '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok/1+=</NextContinuationToken><Contents><Key>library/v/a&amp;b.ts</Key></Contents></ListBucketResult>'
            : '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>library/v/c.ts</Key></Contents></ListBucketResult>',
          { status: 200 },
        ),
    );
    expect(await m.storage.list('library/v/')).toEqual(['library/v/a&b.ts', 'library/v/c.ts']);
    expect(m.calls[0]!.url).toBe(
      `https://${ACCOUNT}.r2.cloudflarestorage.com/my-bucket?list-type=2&prefix=library%2Fv%2F`,
    );
    expect(m.calls[1]!.url).toContain(
      'continuation-token=tok%2F1%2B%3D&list-type=2&prefix=library%2Fv%2F',
    );
  });

  it('downloads an object to a file by streaming it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'r2-spec-'));
    try {
      const m = make(() => new Response('video-bytes', { status: 200 }));
      await m.storage.downloadToFile('library-src/v/source.mp4', join(dir, 'sub', 'source.mp4'));
      expect((await readFile(join(dir, 'sub', 'source.mp4'))).toString()).toBe('video-bytes');
      await expect(
        make(() => new Response(null, { status: 404 })).storage.downloadToFile('k', join(dir, 'x')),
      ).rejects.toBeDefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

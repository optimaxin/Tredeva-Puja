import { R2ImageStorage } from './r2-image-storage.js';

const NOW = new Date('2026-11-24T10:20:30Z');

function make(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(null, { status }));
  }) as unknown as typeof fetch;
  const storage = new R2ImageStorage(
    'acct123',
    'AKID',
    'SECRET',
    'tredeva-public',
    'https://img.example.com/',
    fetchImpl,
    () => NOW,
  );
  return { storage, calls };
}

describe('R2ImageStorage', () => {
  it('PUTs a signed, immutable object to the account endpoint', async () => {
    const { storage, calls } = make();
    await storage.put('catalog/pujas/abc/1234abcd.jpg', Buffer.from('x'), 'image/jpeg');
    const [call] = calls;
    expect(call!.url).toBe(
      'https://acct123.r2.cloudflarestorage.com/tredeva-public/catalog/pujas/abc/1234abcd.jpg',
    );
    expect(call!.init.method).toBe('PUT');
    const h = call!.init.headers as Record<string, string>;
    expect(h['content-type']).toBe('image/jpeg');
    expect(h['cache-control']).toContain('immutable');
    expect(h['x-amz-date']).toBe('20261124T102030Z');
    expect(h.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/20261124\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(h.host).toBeUndefined(); // fetch sets Host itself
  });

  it('turns an R2 failure into 502 STORAGE_UNAVAILABLE', async () => {
    const { storage } = make(403);
    await expect(storage.put('k', Buffer.from('x'), 'image/png')).rejects.toMatchObject({
      response: { code: 'STORAGE_UNAVAILABLE' },
    });
  });

  it('remove never throws', async () => {
    const { storage } = make(500);
    await expect(storage.remove('k')).resolves.toBeUndefined();
  });

  it('builds public URLs from the base without a double slash', () => {
    expect(make().storage.publicUrl('catalog/a.jpg')).toBe('https://img.example.com/catalog/a.jpg');
  });
});

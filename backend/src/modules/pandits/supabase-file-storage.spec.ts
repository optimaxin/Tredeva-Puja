import { HttpException } from '@nestjs/common';
import { SupabaseFileStorage } from './storage/supabase-file-storage.js';
import { NotConfiguredFileStorage } from './storage/private-file-storage.js';

const KEY = 'service-role-key-do-not-log-0123456789';

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = ((url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(handler(String(url), init ?? {}));
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const codeOf = (e: unknown): string => (e as HttpException).getResponse()['code' as never];

describe('SupabaseFileStorage', () => {
  it('uploads to the private bucket with the service role key and no upsert', async () => {
    const { fn, calls } = mockFetch(() => new Response('{}', { status: 200 }));
    const s = new SupabaseFileStorage('https://abc.supabase.co/', KEY, 'kyc-documents', fn);
    await s.put('pandit-1/photo/a b.jpg', Buffer.from([1, 2, 3]), 'image/jpeg');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://abc.supabase.co/storage/v1/object/kyc-documents/pandit-1/photo/a%20b.jpg',
    );
    expect(calls[0]!.init.method).toBe('POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      apikey: KEY,
      'Content-Type': 'image/jpeg',
      'x-upsert': 'false',
    });
  });

  it('turns a failed upload into 502 STORAGE_UNAVAILABLE without leaking the key', async () => {
    const { fn } = mockFetch(() => new Response('denied', { status: 403 }));
    const s = new SupabaseFileStorage('https://abc.supabase.co', KEY, 'kyc-documents', fn);
    const err = await s.put('p/x.jpg', Buffer.from([1]), 'image/jpeg').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(502);
    expect(codeOf(err)).toBe('STORAGE_UNAVAILABLE');
    expect(JSON.stringify((err as HttpException).getResponse())).not.toContain(KEY);
  });

  it('turns a network error or a timeout into STORAGE_UNAVAILABLE', async () => {
    const boom = (() => Promise.reject(new Error('ECONNRESET'))) as unknown as typeof fetch;
    const s = new SupabaseFileStorage('https://abc.supabase.co', KEY, 'kyc-documents', boom);
    expect(
      codeOf(await s.put('p/x.jpg', Buffer.from([1]), 'image/jpeg').catch((e: unknown) => e)),
    ).toBe('STORAGE_UNAVAILABLE');
    expect(codeOf(await s.createSignedUrl('p/x.jpg', 300).catch((e: unknown) => e))).toBe(
      'STORAGE_UNAVAILABLE',
    );
  });

  it('signs a URL for the requested TTL and builds the absolute URL', async () => {
    const { fn, calls } = mockFetch(
      () =>
        new Response(
          JSON.stringify({ signedURL: '/object/sign/kyc-documents/p/x.jpg?token=abc' }),
          {
            status: 200,
          },
        ),
    );
    const s = new SupabaseFileStorage('https://abc.supabase.co', KEY, 'kyc-documents', fn);
    const before = Date.now();
    const out = await s.createSignedUrl('p/x.jpg', 300);
    expect(out.url).toBe(
      'https://abc.supabase.co/storage/v1/object/sign/kyc-documents/p/x.jpg?token=abc',
    );
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 299_000);
    expect(out.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(calls[0]!.url).toBe(
      'https://abc.supabase.co/storage/v1/object/sign/kyc-documents/p/x.jpg',
    );
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ expiresIn: 300 });
  });

  it('rejects a sign response without a URL', async () => {
    const { fn } = mockFetch(() => new Response('{}', { status: 200 }));
    const s = new SupabaseFileStorage('https://abc.supabase.co', KEY, 'kyc-documents', fn);
    expect(codeOf(await s.createSignedUrl('p/x.jpg', 300).catch((e: unknown) => e))).toBe(
      'STORAGE_UNAVAILABLE',
    );
  });

  it('remove is best effort: it never throws', async () => {
    const { fn, calls } = mockFetch(() => new Response('nope', { status: 500 }));
    const s = new SupabaseFileStorage('https://abc.supabase.co', KEY, 'kyc-documents', fn);
    await expect(s.remove('p/x.jpg')).resolves.toBeUndefined();
    expect(calls[0]!.init.method).toBe('DELETE');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ prefixes: ['p/x.jpg'] });
    const boom = (() => Promise.reject(new Error('down'))) as unknown as typeof fetch;
    await expect(
      new SupabaseFileStorage('https://a.co', KEY, 'b', boom).remove('p'),
    ).resolves.toBeUndefined();
  });
});

describe('NotConfiguredFileStorage', () => {
  it('answers 503 STORAGE_NOT_CONFIGURED for upload and signing, and ignores remove', async () => {
    const s = new NotConfiguredFileStorage();
    expect(s.isConfigured()).toBe(false);
    const put = await s.put().catch((e: unknown) => e);
    expect((put as HttpException).getStatus()).toBe(503);
    expect(codeOf(put)).toBe('STORAGE_NOT_CONFIGURED');
    expect(codeOf(await s.createSignedUrl().catch((e: unknown) => e))).toBe(
      'STORAGE_NOT_CONFIGURED',
    );
    await expect(s.remove()).resolves.toBeUndefined();
  });
});

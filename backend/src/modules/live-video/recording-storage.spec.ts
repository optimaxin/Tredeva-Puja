import {
  R2RecordingStorage,
  RecordingStorageError,
  UnconfiguredRecordingStorage,
  createRecordingStorage,
} from './recording-storage.js';
import { validateEnv } from '../../config/env.js';

const NOW = new Date('2026-12-03T04:30:00Z');
const make = (fetchImpl: typeof fetch) =>
  new R2RecordingStorage(
    '0123456789abcdef0123456789abcdef',
    'AKIATEST',
    'secret',
    'private-recordings',
    fetchImpl,
    () => NOW,
  );

describe('R2RecordingStorage', () => {
  it('presigns a GET for the private bucket only (path-style on the account endpoint, region auto, 15 min)', () => {
    const url = new URL(make(fetch).presignGet('recordings/b1/r1.mp4', 900, NOW));
    expect(url.host).toBe('0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/private-recordings/recordings/b1/r1.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('AKIATEST/20261203/auto/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.href).not.toContain('secret');
  });

  it('gives Egress the private bucket as an R2 target', () => {
    expect(make(fetch).egressTarget()).toEqual({
      accessKeyId: 'AKIATEST',
      secretAccessKey: 'secret',
      bucket: 'private-recordings',
      endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
      region: 'auto',
    });
  });

  it('delete: a signed DELETE; 204 and 404 are success, anything else (or a network error) throws', async () => {
    const seen: { url: string; method: string; headers: Record<string, string> }[] = [];
    const answer = (status: number) =>
      ((url: string, init: RequestInit) => {
        seen.push({ url, method: init.method!, headers: init.headers as Record<string, string> });
        return Promise.resolve(new Response(null, { status }));
      }) as unknown as typeof fetch;
    await make(answer(204)).delete('recordings/b1/r1.mp4');
    await make(answer(404)).delete('recordings/b1/r1.mp4');
    expect(seen[0]).toMatchObject({
      method: 'DELETE',
      url: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/private-recordings/recordings/b1/r1.mp4',
    });
    expect(seen[0]!.headers['Authorization']).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIATEST\/20261203\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    await expect(make(answer(403)).delete('k')).rejects.toBeInstanceOf(RecordingStorageError);
    await expect(make(answer(500)).delete('k')).rejects.toBeInstanceOf(RecordingStorageError);
    await expect(make(() => Promise.reject(new Error('down'))).delete('k')).rejects.toBeInstanceOf(
      RecordingStorageError,
    );
  });
});

describe('createRecordingStorage', () => {
  const creds = {
    R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    R2_ACCESS_KEY_ID: 'AK',
    R2_SECRET_ACCESS_KEY: 'SK',
  };
  it('needs the R2 credentials AND R2_RECORDINGS_BUCKET; the public catalog bucket is never a fallback', () => {
    expect(
      createRecordingStorage(validateEnv({ ...creds, R2_BUCKET: 'public-catalog' })),
    ).toBeInstanceOf(UnconfiguredRecordingStorage);
    expect(
      createRecordingStorage(
        validateEnv({
          ...creds,
          R2_BUCKET: 'public-catalog',
          R2_RECORDINGS_BUCKET: 'private-recordings',
        }),
      ),
    ).toBeInstanceOf(R2RecordingStorage);
    const none = new UnconfiguredRecordingStorage();
    expect(none.isConfigured()).toBe(false);
    expect(none.egressTarget()).toBeNull();
    expect(() => none.presignGet()).toThrow(RecordingStorageError);
  });
});

import { presignUrl } from './presign.js';

describe('presignUrl (SigV4 query signing)', () => {
  // The worked example from the AWS S3 docs, "Authenticating Requests: Using Query Parameters".
  it('matches the AWS documented presigned GET example', () => {
    const url = presignUrl({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      expiresSeconds: 86400,
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 's3',
      amzDate: '20130524T000000Z',
    });
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('pins extra signed headers (content-type) and changes the signature when they change', () => {
    const base = {
      method: 'PUT' as const,
      host: 'acc.r2.cloudflarestorage.com',
      path: '/bkt/library-src/x/source.mp4',
      expiresSeconds: 3600,
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      region: 'auto',
      service: 's3',
      amzDate: '20261129T100000Z',
    };
    const a = presignUrl({ ...base, signedHeaders: { 'Content-Type': 'video/mp4' } });
    const b = presignUrl({ ...base, signedHeaders: { 'Content-Type': 'video/webm' } });
    expect(a).toContain('X-Amz-SignedHeaders=content-type%3Bhost');
    expect(a).not.toBe(b);
    expect(a.split('X-Amz-Signature=')[1]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects a non positive expiry', () => {
    expect(() =>
      presignUrl({
        method: 'PUT',
        host: 'h',
        path: '/p',
        expiresSeconds: 0,
        accessKeyId: 'a',
        secretAccessKey: 's',
        region: 'auto',
        service: 's3',
        amzDate: '20261129T100000Z',
      }),
    ).toThrow();
  });
});

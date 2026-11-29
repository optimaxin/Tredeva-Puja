import { presignGetUrl } from './presign.js';

describe('presignGetUrl', () => {
  it('reproduces the AWS documentation example for a presigned GET (SigV4, query-string signing)', () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
    const url = presignGetUrl({
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 's3',
      expiresSeconds: 86400,
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('changes the signature with the key, the expiry and the time', () => {
    const base = {
      host: 'acct.r2.cloudflarestorage.com',
      path: '/private-recordings/recordings/b/r.mp4',
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      region: 'auto',
      service: 's3',
      expiresSeconds: 900,
      now: new Date('2026-12-03T04:30:00Z'),
    };
    const sig = (o: Partial<typeof base>) =>
      /X-Amz-Signature=([0-9a-f]{64})/.exec(presignGetUrl({ ...base, ...o }))![1];
    const s0 = sig({});
    expect(sig({ path: '/private-recordings/recordings/b/other.mp4' })).not.toBe(s0);
    expect(sig({ expiresSeconds: 901 })).not.toBe(s0);
    expect(sig({ now: new Date('2026-12-03T04:30:01Z') })).not.toBe(s0);
    expect(sig({ secretAccessKey: 'SK2' })).not.toBe(s0);
    expect(presignGetUrl(base)).toContain('X-Amz-Expires=900');
  });
});

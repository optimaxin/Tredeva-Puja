import { encodeSegment, sha256Hex, signV4, toAmzDate } from './sigv4.js';

// The worked example from the AWS S3 docs ("Signature Calculations for the Authorization Header",
// GET Object with a Range header).
describe('AWS Signature V4', () => {
  it('matches the AWS documented GET Object example', () => {
    const { authorization, signedHeaders } = signV4({
      method: 'GET',
      path: '/test.txt',
      headers: {
        Host: 'examplebucket.s3.amazonaws.com',
        Range: 'bytes=0-9',
        'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        'x-amz-date': '20130524T000000Z',
      },
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 's3',
      amzDate: '20130524T000000Z',
    });
    expect(signedHeaders).toBe('host;range;x-amz-content-sha256;x-amz-date');
    expect(authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('encodes path segments per RFC 3986', () => {
    expect(encodeSegment("a b!'()*")).toBe('a%20b%21%27%28%29%2A');
    expect(encodeSegment('catalog')).toBe('catalog');
  });

  it('formats the amz date and hashes the empty payload', () => {
    expect(toAmzDate(new Date('2026-11-24T10:20:30.456Z'))).toBe('20261124T102030Z');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

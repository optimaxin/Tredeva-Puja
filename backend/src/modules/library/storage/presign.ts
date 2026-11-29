import { createHash, createHmac } from 'node:crypto';
import { encodeSegment } from '../../catalog/storage/sigv4.js';

const sha256Hex = (data: string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest();

export interface PresignInput {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  host: string;
  /** Already URI-encoded absolute path, e.g. `/bucket/library-src/<id>/source.mp4`. */
  path: string;
  /** Extra headers that become part of the signature (the client MUST then send exactly these). `host` is implicit. */
  signedHeaders?: Record<string, string>;
  expiresSeconds: number;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
  /** `YYYYMMDDTHHMMSSZ` */
  amzDate: string;
}

/**
 * AWS Signature V4 QUERY-STRING signing (a presigned URL), payload `UNSIGNED-PAYLOAD`. Verified against the AWS S3
 * docs example in presign.spec.ts. Whether Cloudflare R2 accepts exactly this form with a pinned Content-Type could
 * not be tested without credentials: UNVERIFIED against a real bucket.
 */
export function presignUrl(input: PresignInput): string {
  if (!Number.isInteger(input.expiresSeconds) || input.expiresSeconds < 1) {
    throw new Error('expiresSeconds must be a positive integer');
  }
  const date = input.amzDate.slice(0, 8);
  const scope = `${date}/${input.region}/${input.service}/aws4_request`;
  const headers: [string, string][] = [
    ['host', input.host],
    ...Object.entries(input.signedHeaders ?? {}).map(
      ([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')] as [string, string],
    ),
  ];
  headers.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const signedHeaders = headers.map(([k]) => k).join(';');
  const query: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${input.accessKeyId}/${scope}`],
    ['X-Amz-Date', input.amzDate],
    ['X-Amz-Expires', String(input.expiresSeconds)],
    ['X-Amz-SignedHeaders', signedHeaders],
  ];
  const canonicalQuery = query
    .map(([k, v]) => [encodeSegment(k), encodeSegment(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonicalRequest = [
    input.method,
    input.path,
    canonicalQuery,
    headers.map(([k, v]) => `${k}:${v}\n`).join(''),
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', input.amzDate, scope, sha256Hex(canonicalRequest)].join(
    '\n',
  );
  const kSigning = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, date), input.region), input.service),
    'aws4_request',
  );
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return `https://${input.host}${input.path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

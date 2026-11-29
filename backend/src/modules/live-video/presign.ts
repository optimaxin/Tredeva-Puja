import { encodeSegment, signV4, toAmzDate } from '../catalog/storage/sigv4.js';

export interface PresignGetInput {
  host: string;
  /** Already URI-encoded absolute path, e.g. `/bucket/recordings/x.mp4`. */
  path: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
  expiresSeconds: number;
  now: Date;
}

/**
 * An AWS Signature V4 PRESIGNED GET URL (query-string signing) built on the Phase 4 `signV4` helper: the canonical request of a
 * presigned URL is the header-signed one with the `X-Amz-*` parameters in the (sorted, encoded) query, `host` as the only signed
 * header and `UNSIGNED-PAYLOAD`; the signature is the one `signV4` puts in its Authorization header. Checked against the AWS
 * documentation's example vector (see presign.spec.ts). R2 accepts the same scheme (region `auto`, service `s3`).
 */
export function presignGetUrl(i: PresignGetInput): string {
  const amzDate = toAmzDate(i.now);
  const credential = `${i.accessKeyId}/${amzDate.slice(0, 8)}/${i.region}/${i.service}/aws4_request`;
  const params: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', credential],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(i.expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const query = params
    .map(([k, v]) => [encodeSegment(k), encodeSegment(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const { authorization } = signV4({
    method: 'GET',
    path: i.path,
    query,
    headers: { host: i.host },
    payloadHash: 'UNSIGNED-PAYLOAD',
    accessKeyId: i.accessKeyId,
    secretAccessKey: i.secretAccessKey,
    region: i.region,
    service: i.service,
    amzDate,
  });
  const signature = /Signature=([0-9a-f]{64})$/.exec(authorization)?.[1];
  if (!signature) throw new Error('could not derive the presigned signature');
  return `https://${i.host}${i.path}?${query}&X-Amz-Signature=${signature}`;
}

import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Logger } from '@nestjs/common';
import { encodeSegment, sha256Hex, signV4, toAmzDate } from '../../catalog/storage/sigv4.js';
import {
  libraryStorageUnavailable,
  type LibraryStorage,
  type PresignedUpload,
  type StoredObjectInfo,
} from './library-storage.js';
import { presignUrl } from './presign.js';

type FetchLike = typeof fetch;

/**
 * The library bucket over R2's S3-compatible API (hand-written SigV4, like the catalog images): presigned PUT for the
 * browser upload, HEAD / GET / PUT / DELETE / ListObjectsV2 for the API and the transcoder. Never logs keys or
 * credentials. Not exercised against a real bucket (no credentials here): UNVERIFIED beyond mocked-`fetch` specs and
 * the AWS signing examples.
 */
export class R2LibraryStorage implements LibraryStorage {
  private readonly logger = new Logger(R2LibraryStorage.name);
  readonly host: string;

  constructor(
    accountId: string,
    private readonly accessKeyId: string,
    private readonly secretAccessKey: string,
    private readonly bucket: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly timeoutMs = 30_000,
    private readonly downloadTimeoutMs = 2 * 3_600_000,
  ) {
    this.host = `${accountId}.r2.cloudflarestorage.com`;
  }

  isConfigured(): boolean {
    return true;
  }

  private objectPath(key: string): string {
    return `/${encodeSegment(this.bucket)}/${key.split('/').map(encodeSegment).join('/')}`;
  }

  presignUpload(key: string, contentType: string, expiresSeconds: number): PresignedUpload {
    const now = this.now();
    const url = presignUrl({
      method: 'PUT',
      host: this.host,
      path: this.objectPath(key),
      signedHeaders: { 'content-type': contentType },
      expiresSeconds,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: 'auto',
      service: 's3',
      amzDate: toAmzDate(now),
    });
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(now.getTime() + expiresSeconds * 1000),
    };
  }

  private async send(
    method: 'GET' | 'PUT' | 'DELETE' | 'HEAD',
    path: string,
    opts: {
      query?: string;
      body?: Buffer | null;
      extra?: Record<string, string>;
      timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const body = opts.body ?? null;
    const payloadHash = sha256Hex(body ?? '');
    const amzDate = toAmzDate(this.now());
    const headers = {
      host: this.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...opts.extra,
    };
    const { authorization } = signV4({
      method,
      path,
      query: opts.query,
      headers,
      payloadHash,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: 'auto',
      service: 's3',
      amzDate,
    });
    const sendHeaders = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== 'host'));
    try {
      return await this.fetchImpl(
        `https://${this.host}${path}${opts.query ? `?${opts.query}` : ''}`,
        {
          method,
          headers: { ...sendHeaders, Authorization: authorization },
          body: body ? new Uint8Array(body) : undefined,
          signal: AbortSignal.timeout(opts.timeoutMs ?? this.timeoutMs),
        },
      );
    } catch (err) {
      this.logger.error({ err }, `R2 ${method} failed`);
      throw libraryStorageUnavailable();
    }
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    const res = await this.send('HEAD', this.objectPath(key));
    if (res.status === 404) return null;
    if (!res.ok) {
      this.logger.error(`R2 HEAD answered ${res.status}`);
      throw libraryStorageUnavailable();
    }
    const len = Number(res.headers.get('content-length'));
    if (!Number.isFinite(len)) throw libraryStorageUnavailable();
    return { sizeBytes: len, contentType: res.headers.get('content-type') };
  }

  async put(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<void> {
    const res = await this.send('PUT', this.objectPath(key), {
      body,
      extra: { 'content-type': contentType, 'cache-control': cacheControl },
    });
    if (!res.ok) {
      this.logger.error(`R2 PUT answered ${res.status}`);
      throw libraryStorageUnavailable();
    }
  }

  async remove(key: string): Promise<void> {
    try {
      const res = await this.send('DELETE', this.objectPath(key));
      if (!res.ok && res.status !== 404) this.logger.warn(`R2 DELETE answered ${res.status}`);
    } catch {
      // best effort
    }
  }

  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | null = null;
    do {
      const params: [string, string][] = [
        ['list-type', '2'],
        ['prefix', prefix],
      ];
      if (token) params.push(['continuation-token', token]);
      const query = params
        .map(([k, v]) => [encodeSegment(k), encodeSegment(v)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}=${v}`)
        .join('&');
      const res = await this.send('GET', `/${encodeSegment(this.bucket)}`, { query });
      if (!res.ok) {
        this.logger.error(`R2 LIST answered ${res.status}`);
        throw libraryStorageUnavailable();
      }
      const xml = await res.text();
      for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) keys.push(decodeXml(m[1]!));
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
      const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);
      token = truncated && next ? decodeXml(next[1]!) : null;
    } while (token);
    return keys;
  }

  async downloadToFile(key: string, filePath: string): Promise<void> {
    const res = await this.send('GET', this.objectPath(key), { timeoutMs: this.downloadTimeoutMs });
    if (!res.ok || !res.body) {
      this.logger.error(`R2 GET answered ${res.status}`);
      throw libraryStorageUnavailable();
    }
    await mkdir(dirname(filePath), { recursive: true });
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(filePath));
  }
}

const decodeXml = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

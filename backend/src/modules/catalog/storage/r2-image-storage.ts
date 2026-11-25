import { Logger } from '@nestjs/common';
import { imageStorageUnavailable, type ImageStorage } from './image-storage.js';
import { encodeSegment, sha256Hex, signV4, toAmzDate } from './sigv4.js';

type FetchLike = typeof fetch;

/**
 * Cloudflare R2 over its S3-compatible API with a hand-written SigV4 (one PUT, one DELETE: not worth the
 * AWS SDK). Never logs keys or credentials. Objects are immutable (content-addressed keys), so they are
 * stored with a one-year immutable Cache-Control.
 */
export class R2ImageStorage implements ImageStorage {
  private readonly logger = new Logger(R2ImageStorage.name);
  private readonly host: string;
  private readonly publicBase: string | null;

  constructor(
    accountId: string,
    private readonly accessKeyId: string,
    private readonly secretAccessKey: string,
    private readonly bucket: string,
    publicBaseUrl: string | undefined,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly timeoutMs = 15_000,
  ) {
    this.host = `${accountId}.r2.cloudflarestorage.com`;
    this.publicBase = publicBaseUrl ? publicBaseUrl.replace(/\/+$/, '') : null;
  }

  isConfigured(): boolean {
    return true;
  }

  publicUrl(key: string): string | null {
    return this.publicBase ? `${this.publicBase}/${key}` : null;
  }

  private async send(
    method: 'PUT' | 'DELETE',
    key: string,
    body: Buffer | null,
    extra: Record<string, string>,
  ): Promise<Response> {
    const path = `/${encodeSegment(this.bucket)}/${key.split('/').map(encodeSegment).join('/')}`;
    const payloadHash = sha256Hex(body ?? '');
    const amzDate = toAmzDate(this.now());
    const headers = {
      host: this.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...extra,
    };
    const { authorization } = signV4({
      method,
      path,
      headers,
      payloadHash,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: 'auto',
      service: 's3',
      amzDate,
    });
    // fetch sets Host itself
    const sendHeaders = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== 'host'));
    try {
      return await this.fetchImpl(`https://${this.host}${path}`, {
        method,
        headers: { ...sendHeaders, Authorization: authorization },
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      this.logger.error({ err }, `R2 ${method} failed`);
      throw imageStorageUnavailable();
    }
  }

  async put(key: string, body: Buffer, mimeType: string): Promise<void> {
    const res = await this.send('PUT', key, body, {
      'content-type': mimeType,
      'cache-control': 'public, max-age=31536000, immutable',
    });
    if (!res.ok) {
      this.logger.error(`R2 upload answered ${res.status}`);
      throw imageStorageUnavailable();
    }
  }

  async remove(key: string): Promise<void> {
    try {
      const res = await this.send('DELETE', key, null, {});
      if (!res.ok && res.status !== 404) this.logger.warn(`R2 delete answered ${res.status}`);
    } catch {
      // best effort
    }
  }
}

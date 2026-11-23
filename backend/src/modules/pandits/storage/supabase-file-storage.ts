import { Logger } from '@nestjs/common';
import { storageUnavailable, type PrivateFileStorage } from './private-file-storage.js';

type FetchLike = typeof fetch;

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

/**
 * Supabase Storage over its REST API with the service role key (server only; the bucket has no
 * policies, so no other role can read it). Never logs keys, paths with PII or signed URLs.
 */
export class SupabaseFileStorage implements PrivateFileStorage {
  private readonly logger = new Logger(SupabaseFileStorage.name);
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly serviceRoleKey: string,
    private readonly bucket: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly timeoutMs = 15_000,
  ) {
    this.base = `${baseUrl.replace(/\/+$/, '')}/storage/v1`;
  }

  isConfigured(): boolean {
    return true;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
  }

  private async call(url: string, init: RequestInit, what: string): Promise<Response> {
    try {
      return await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      this.logger.error({ err }, `Storage ${what} failed`);
      throw storageUnavailable();
    }
  }

  async put(path: string, body: Buffer, mimeType: string): Promise<void> {
    const res = await this.call(
      `${this.base}/object/${this.bucket}/${encodePath(path)}`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': mimeType, 'x-upsert': 'false' }),
        body: new Uint8Array(body),
      },
      'upload',
    );
    if (!res.ok) {
      this.logger.error(`Storage upload answered ${res.status}`);
      throw storageUnavailable();
    }
  }

  async createSignedUrl(
    path: string,
    ttlSeconds: number,
  ): Promise<{ url: string; expiresAt: Date }> {
    const res = await this.call(
      `${this.base}/object/sign/${this.bucket}/${encodePath(path)}`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ expiresIn: ttlSeconds }),
      },
      'sign',
    );
    if (!res.ok) {
      this.logger.error(`Storage sign answered ${res.status}`);
      throw storageUnavailable();
    }
    const json = (await res.json().catch(() => null)) as { signedURL?: unknown } | null;
    const signed = typeof json?.signedURL === 'string' ? json.signedURL : null;
    if (!signed) throw storageUnavailable();
    // Supabase returns a path like `/object/sign/<bucket>/<path>?token=...`.
    const url = signed.startsWith('http')
      ? signed
      : `${this.base}${signed.startsWith('/') ? '' : '/'}${signed}`;
    return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }

  async remove(path: string): Promise<void> {
    try {
      const res = await this.call(
        `${this.base}/object/${this.bucket}`,
        {
          method: 'DELETE',
          headers: this.headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ prefixes: [path] }),
        },
        'remove',
      );
      if (!res.ok) this.logger.warn(`Storage remove answered ${res.status}`);
    } catch {
      // Best effort: an orphaned object is invisible (private bucket) and swept by a later job.
    }
  }
}

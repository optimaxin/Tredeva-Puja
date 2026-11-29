import { Logger } from '@nestjs/common';
import type { Env } from '../../config/env.schema.js';
import { encodeSegment, sha256Hex, signV4, toAmzDate } from '../catalog/storage/sigv4.js';
import type { RecordingTarget } from './livekit-api.js';
import { presignGetUrl } from './presign.js';

/** Injection token for the PRIVATE recordings bucket. */
export const RECORDING_STORAGE = Symbol('RECORDING_STORAGE');

export class RecordingStorageError extends Error {
  constructor(message = 'recording storage unavailable') {
    super(message);
    this.name = 'RecordingStorageError';
  }
}

/**
 * The private bucket recordings are written to (by LiveKit Egress) and read from (by a short-lived signed GET). It is NEVER the
 * public catalog bucket: `R2_RECORDINGS_BUCKET` has no fallback, and the env schema refuses it equal to `R2_BUCKET`.
 */
export interface RecordingStorage {
  isConfigured(): boolean;
  /** What the Egress service needs to write into the bucket; null when not configured. */
  egressTarget(): RecordingTarget | null;
  /** A signed GET URL valid for `ttlSeconds` from `now`. */
  presignGet(key: string, ttlSeconds: number, now: Date): string;
  /** Deletes the object. A missing object is success (S3 DELETE is idempotent). Throws RecordingStorageError otherwise. */
  delete(key: string): Promise<void>;
}

type FetchLike = typeof fetch;
const R2_REGION = 'auto';

export class R2RecordingStorage implements RecordingStorage {
  private readonly logger = new Logger('RecordingStorage');
  private readonly host: string;

  constructor(
    accountId: string,
    private readonly accessKeyId: string,
    private readonly secretAccessKey: string,
    private readonly bucket: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly timeoutMs = 15_000,
  ) {
    this.host = `${accountId}.r2.cloudflarestorage.com`;
  }

  isConfigured(): boolean {
    return true;
  }

  egressTarget(): RecordingTarget {
    return {
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      bucket: this.bucket,
      endpoint: `https://${this.host}`,
      region: R2_REGION,
    };
  }

  private path(key: string): string {
    return `/${encodeSegment(this.bucket)}/${key.split('/').map(encodeSegment).join('/')}`;
  }

  presignGet(key: string, ttlSeconds: number, now: Date): string {
    return presignGetUrl({
      host: this.host,
      path: this.path(key),
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: R2_REGION,
      service: 's3',
      expiresSeconds: ttlSeconds,
      now,
    });
  }

  async delete(key: string): Promise<void> {
    const path = this.path(key);
    const payloadHash = sha256Hex('');
    const amzDate = toAmzDate(this.now());
    const headers = { host: this.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    const { authorization } = signV4({
      method: 'DELETE',
      path,
      headers,
      payloadHash,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      region: R2_REGION,
      service: 's3',
      amzDate,
    });
    let res: Response;
    try {
      res = await this.fetchImpl(`https://${this.host}${path}`, {
        method: 'DELETE',
        headers: {
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': amzDate,
          Authorization: authorization,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      this.logger.error(`R2 recording delete unreachable: ${(err as Error).message}`);
      throw new RecordingStorageError();
    }
    if (!res.ok && res.status !== 404) {
      this.logger.error(`R2 recording delete answered ${res.status}`);
      throw new RecordingStorageError();
    }
  }
}

/** Not configured: reads and deletes fail, `isConfigured()` is false. */
export class UnconfiguredRecordingStorage implements RecordingStorage {
  isConfigured(): boolean {
    return false;
  }
  egressTarget(): null {
    return null;
  }
  presignGet(): string {
    throw new RecordingStorageError('recording storage is not configured');
  }
  delete(): Promise<void> {
    return Promise.reject(new RecordingStorageError('recording storage is not configured'));
  }
}

export function createRecordingStorage(env: Env): RecordingStorage {
  if (
    env.R2_ACCOUNT_ID &&
    env.R2_ACCESS_KEY_ID &&
    env.R2_SECRET_ACCESS_KEY &&
    env.R2_RECORDINGS_BUCKET
  ) {
    return new R2RecordingStorage(
      env.R2_ACCOUNT_ID,
      env.R2_ACCESS_KEY_ID,
      env.R2_SECRET_ACCESS_KEY,
      env.R2_RECORDINGS_BUCKET,
    );
  }
  return new UnconfiguredRecordingStorage();
}

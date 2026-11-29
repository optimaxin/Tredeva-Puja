import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { HttpException, HttpStatus } from '@nestjs/common';

export const LIBRARY_STORAGE = Symbol('LIBRARY_STORAGE');

export interface PresignedUpload {
  url: string;
  method: 'PUT';
  /** Headers the browser MUST send with the PUT (they are part of the signature). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObjectInfo {
  sizeBytes: number;
  contentType: string | null;
}

/**
 * The library bucket on Cloudflare R2 (docs/PHASE8_CONTRACT.md, decision 6): `library-src/<id>/source.<ext>` (private)
 * and `library/<id>/...` (HLS output + poster, served only through the Worker). The API never proxies video bytes.
 */
export interface LibraryStorage {
  isConfigured(): boolean;
  /** A presigned PUT of ONE object key (server generated) with the content type pinned. */
  presignUpload(key: string, contentType: string, expiresSeconds: number): PresignedUpload;
  /** null when the object does not exist. */
  head(key: string): Promise<StoredObjectInfo | null>;
  put(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<void>;
  /** Best effort; a missing object is not an error. */
  remove(key: string): Promise<void>;
  /** Every key under a prefix (follows pagination). */
  list(prefix: string): Promise<string[]>;
  /** Streams an object to a local file (the transcoder's source). */
  downloadToFile(key: string, filePath: string): Promise<void>;
}

export const libraryStorageUnavailable = () =>
  new HttpException(
    { code: 'STORAGE_UNAVAILABLE', message: 'Video storage is temporarily unavailable' },
    HttpStatus.BAD_GATEWAY,
  );

export const libraryStorageNotConfigured = () =>
  new HttpException(
    {
      code: 'LIBRARY_NOT_CONFIGURED',
      message: 'The video library is not configured (LIBRARY_* and R2_* environment variables)',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );

/** Used when R2 / LIBRARY_BUCKET are missing (dev only). */
export class NotConfiguredLibraryStorage implements LibraryStorage {
  isConfigured(): boolean {
    return false;
  }
  presignUpload(): PresignedUpload {
    throw libraryStorageNotConfigured();
  }
  head(): Promise<StoredObjectInfo | null> {
    return Promise.reject(libraryStorageNotConfigured());
  }
  put(): Promise<void> {
    return Promise.reject(libraryStorageNotConfigured());
  }
  remove(): Promise<void> {
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([]);
  }
  downloadToFile(): Promise<void> {
    return Promise.reject(libraryStorageNotConfigured());
  }
}

/** Test double. Tests "upload" by setting an object directly. */
export class InMemoryLibraryStorage implements LibraryStorage {
  readonly objects = new Map<
    string,
    { body: Buffer; contentType: string; cacheControl?: string }
  >();
  readonly presigned: { key: string; contentType: string; expiresSeconds: number }[] = [];
  readonly removed: string[] = [];
  failNextPut = false;
  failHead = false;

  isConfigured(): boolean {
    return true;
  }
  presignUpload(key: string, contentType: string, expiresSeconds: number): PresignedUpload {
    this.presigned.push({ key, contentType, expiresSeconds });
    return {
      url: `https://r2.test/${key}?X-Amz-Signature=fake`,
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(Date.now() + expiresSeconds * 1000),
    };
  }
  /** Simulates the browser's PUT. */
  upload(key: string, sizeBytes: number, contentType: string): void {
    this.objects.set(key, { body: Buffer.alloc(Math.min(sizeBytes, 16)), contentType });
    this.sizes.set(key, sizeBytes);
  }
  private readonly sizes = new Map<string, number>();
  head(key: string): Promise<StoredObjectInfo | null> {
    if (this.failHead) return Promise.reject(libraryStorageUnavailable());
    const o = this.objects.get(key);
    return Promise.resolve(
      o ? { sizeBytes: this.sizes.get(key) ?? o.body.length, contentType: o.contentType } : null,
    );
  }
  put(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<void> {
    if (this.failNextPut) {
      this.failNextPut = false;
      return Promise.reject(libraryStorageUnavailable());
    }
    this.objects.set(key, { body, contentType, cacheControl });
    this.sizes.set(key, body.length);
    return Promise.resolve();
  }
  remove(key: string): Promise<void> {
    this.objects.delete(key);
    this.sizes.delete(key);
    this.removed.push(key);
    return Promise.resolve();
  }
  list(prefix: string): Promise<string[]> {
    return Promise.resolve([...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort());
  }
  async downloadToFile(key: string, filePath: string): Promise<void> {
    const o = this.objects.get(key);
    if (!o) throw new Error(`no such object ${key}`);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, o.body);
  }
}

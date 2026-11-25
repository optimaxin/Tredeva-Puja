import { HttpException, HttpStatus } from '@nestjs/common';

export const IMAGE_STORAGE = Symbol('IMAGE_STORAGE');

/** Public image storage (Cloudflare R2). Objects are content-addressed, so they are cached forever. */
export interface ImageStorage {
  isConfigured(): boolean;
  put(key: string, body: Buffer, mimeType: string): Promise<void>;
  /** Best effort; a missing object is not an error. */
  remove(key: string): Promise<void>;
  /** The public URL of an object key, or null when no public base URL is configured. */
  publicUrl(key: string): string | null;
}

export const imageStorageNotConfigured = () =>
  new HttpException(
    {
      code: 'STORAGE_NOT_CONFIGURED',
      message: 'Image storage is not configured (R2_* environment variables)',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );

export const imageStorageUnavailable = () =>
  new HttpException(
    { code: 'STORAGE_UNAVAILABLE', message: 'Image storage is temporarily unavailable' },
    HttpStatus.BAD_GATEWAY,
  );

/** Used when R2 credentials are missing (dev only: staging/prod validate them at boot). */
export class NotConfiguredImageStorage implements ImageStorage {
  isConfigured(): boolean {
    return false;
  }
  put(): Promise<void> {
    return Promise.reject(imageStorageNotConfigured());
  }
  remove(): Promise<void> {
    return Promise.resolve();
  }
  publicUrl(): string | null {
    return null;
  }
}

/** Test double. */
export class InMemoryImageStorage implements ImageStorage {
  readonly objects = new Map<string, { body: Buffer; mimeType: string }>();
  failNext = false;

  isConfigured(): boolean {
    return true;
  }
  put(key: string, body: Buffer, mimeType: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(imageStorageUnavailable());
    }
    this.objects.set(key, { body, mimeType });
    return Promise.resolve();
  }
  remove(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
  publicUrl(key: string): string | null {
    return `https://img.test/${key}`;
  }
}

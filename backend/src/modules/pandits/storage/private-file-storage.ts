import { HttpException, HttpStatus } from '@nestjs/common';

export const PRIVATE_FILE_STORAGE = Symbol('PRIVATE_FILE_STORAGE');

/** Private object storage for KYC files. Nothing stored here is ever publicly readable. */
export interface PrivateFileStorage {
  isConfigured(): boolean;
  put(path: string, body: Buffer, mimeType: string): Promise<void>;
  /** A short-lived read URL. The caller decides the TTL; never cache or log it. */
  createSignedUrl(path: string, ttlSeconds: number): Promise<{ url: string; expiresAt: Date }>;
  /** Best effort; a missing object is not an error. */
  remove(path: string): Promise<void>;
}

export const storageNotConfigured = () =>
  new HttpException(
    {
      code: 'STORAGE_NOT_CONFIGURED',
      message: 'Document storage is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );

export const storageUnavailable = () =>
  new HttpException(
    { code: 'STORAGE_UNAVAILABLE', message: 'Document storage is temporarily unavailable' },
    HttpStatus.BAD_GATEWAY,
  );

/** Used when Supabase credentials are missing (dev only: staging/prod validate them at boot). */
export class NotConfiguredFileStorage implements PrivateFileStorage {
  isConfigured(): boolean {
    return false;
  }
  put(): Promise<void> {
    return Promise.reject(storageNotConfigured());
  }
  createSignedUrl(): Promise<{ url: string; expiresAt: Date }> {
    return Promise.reject(storageNotConfigured());
  }
  remove(): Promise<void> {
    return Promise.resolve();
  }
}

import { storageUnavailable, type PrivateFileStorage } from './private-file-storage.js';

/** Test double: keeps objects in a Map and mints fake signed URLs. */
export class InMemoryFileStorage implements PrivateFileStorage {
  readonly objects = new Map<string, { body: Buffer; mimeType: string }>();
  readonly signed: Array<{ path: string; ttlSeconds: number }> = [];
  failPut = false;
  failSign = false;

  isConfigured(): boolean {
    return true;
  }

  put(path: string, body: Buffer, mimeType: string): Promise<void> {
    if (this.failPut) return Promise.reject(storageUnavailable());
    this.objects.set(path, { body, mimeType });
    return Promise.resolve();
  }

  createSignedUrl(path: string, ttlSeconds: number): Promise<{ url: string; expiresAt: Date }> {
    if (this.failSign) return Promise.reject(storageUnavailable());
    this.signed.push({ path, ttlSeconds });
    return Promise.resolve({
      url: `https://storage.test/sign/${encodeURIComponent(path)}?token=t${this.signed.length}`,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    });
  }

  remove(path: string): Promise<void> {
    this.objects.delete(path);
    return Promise.resolve();
  }
}

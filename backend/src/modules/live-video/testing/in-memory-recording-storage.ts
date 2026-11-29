import type { RecordingTarget } from '../livekit-api.js';
import { RecordingStorageError, type RecordingStorage } from '../recording-storage.js';

/** Recording bucket in memory: `objects` are the keys that exist; presigned URLs are fake but carry key and expiry. */
export class InMemoryRecordingStorage implements RecordingStorage {
  configured = true;
  readonly objects = new Set<string>();
  readonly deleted: string[] = [];
  failDelete = false;

  isConfigured(): boolean {
    return this.configured;
  }
  egressTarget(): RecordingTarget | null {
    return this.configured
      ? {
          accessKeyId: 'AKIAFAKE',
          secretAccessKey: 'fake-secret',
          bucket: 'recordings-private',
          endpoint: 'https://acct.r2.cloudflarestorage.com',
          region: 'auto',
        }
      : null;
  }
  presignGet(key: string, ttlSeconds: number, now: Date): string {
    if (!this.configured) throw new RecordingStorageError('not configured');
    return `https://acct.r2.cloudflarestorage.com/recordings-private/${key}?X-Amz-Expires=${ttlSeconds}&X-Amz-Date=${now.toISOString()}&X-Amz-Signature=fake`;
  }
  delete(key: string): Promise<void> {
    if (this.failDelete) return Promise.reject(new RecordingStorageError());
    this.objects.delete(key);
    this.deleted.push(key);
    return Promise.resolve();
  }
}

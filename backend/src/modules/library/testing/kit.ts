import { PERMISSIONS } from '../../../db/schema/permissions.js';
import type { JobOptions, JobQueue, JobHandler } from '../../../queue/job-queue.js';
import type { AuditMeta } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import type { EntitlementService } from '../entitlement.js';
import { LibraryAdminService } from '../library-admin.service.js';
import type { LibraryConfig } from '../library-config.js';
import { LibraryJobsService } from '../library-jobs.service.js';
import { LibraryPublicService } from '../library-public.service.js';
import { LibraryViewerService } from '../library-viewer.service.js';
import {
  CloudflareStreamProvider,
  type StreamAdmin,
  type StreamConfig,
} from '../stream/cloudflare-stream.js';
import { R2StreamProvider } from '../stream/stream-provider.js';
import { InMemoryLibraryStorage } from '../storage/library-storage.js';
import { InMemoryLibraryRepository } from './in-memory.js';

export const SECRET = 'kit-signing-secret-0123456789abcdef0123456789';
export const CDN = 'https://cdn.test';

export const ADMIN: AuthUser = {
  id: '00000000-0000-4000-8000-0000000000a1',
  firebaseUid: 'admin-uid',
  roles: ['admin'],
  permissions: [...PERMISSIONS],
  phoneVerified: true,
  mustChangePassword: false,
};
export const META: AuditMeta = { requestId: 'req-1', ip: '203.0.113.9' };

export const userNamed = (n: number): AuthUser => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  firebaseUid: `uid-${n}`,
  roles: ['customer'],
  permissions: [],
  phoneVerified: true,
  mustChangePassword: false,
});

/** Smallest bytes that sniff as a JPEG / PNG (same idea as catalog/testing/kit). */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 2),
]);

export class RecordingQueue implements JobQueue {
  readonly added: { name: string; data: object; opts?: JobOptions }[] = [];
  failNext = false;
  add<T extends object>(name: string, data: T, opts?: JobOptions): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('redis down'));
    }
    this.added.push({ name, data, opts });
    return Promise.resolve();
  }
  process<T>(_name: string, _handler: JobHandler<T>): void {}
  repeat(): Promise<void> {
    return Promise.resolve();
  }
  start(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** Entitlement stub: the ids in `premium` have it. */
export class StubEntitlement implements EntitlementService {
  readonly premium = new Set<string>();
  hasPremium(userId: string): Promise<boolean> {
    return Promise.resolve(this.premium.has(userId));
  }
}

/** Records lockVideo calls; `fail` makes the next one throw. */
export class FakeStreamAdmin implements StreamAdmin {
  readonly locked: string[] = [];
  configured = true;
  fail = false;
  isConfigured(): boolean {
    return this.configured;
  }
  lockVideo(uid: string): Promise<void> {
    if (this.fail) return Promise.reject(new Error('boom'));
    this.locked.push(uid);
    return Promise.resolve();
  }
}

export function createLibraryKit(
  over: Partial<LibraryConfig> = {},
  stream: { config?: StreamConfig } = {},
) {
  const time = { now: new Date('2026-11-29T10:00:00.000Z') };
  const clock = () => new Date(time.now);
  const repo = new InMemoryLibraryRepository();
  repo.now = clock;
  const storage = new InMemoryLibraryStorage();
  const queue = new RecordingQueue();
  const entitlement = new StubEntitlement();
  const cfg: LibraryConfig = {
    cdnBaseUrl: CDN,
    signingSecret: SECRET,
    playbackTtlSeconds: 14_400,
    maxSourceBytes: 4096 * 1024 * 1024,
    ...over,
  };
  const streamAdmin = new FakeStreamAdmin();
  const admin = new LibraryAdminService(repo, storage, cfg, queue, clock, streamAdmin);
  const pub = new LibraryPublicService(repo, cfg);
  const providers = stream.config
    ? [new CloudflareStreamProvider(stream.config), new R2StreamProvider(cfg)]
    : undefined;
  const viewer = new LibraryViewerService(repo, cfg, entitlement, clock, providers);
  const jobs = new LibraryJobsService(repo, storage, queue, clock);
  return { repo, storage, queue, entitlement, cfg, admin, pub, viewer, jobs, time, clock, streamAdmin };
}
export type LibraryKit = ReturnType<typeof createLibraryKit>;

/** A published video straight in the repository (no admin flow), with a poster and a duration. */
export function seedPublished(
  k: LibraryKit,
  slug: string,
  over: Parameters<InMemoryLibraryRepository['seedVideo']>[0] extends infer T
    ? Partial<T>
    : never = {},
) {
  const v = k.repo.seedVideo({
    slug,
    titleEn: `Title ${slug}`,
    titleHi: `शीर्षक ${slug}`,
    descriptionEn: 'd',
    descriptionHi: 'd',
    status: 'published',
    durationSeconds: 600,
    posterKey: `library/x/poster-abcd1234.jpg`,
    publishedAt: new Date(k.time.now),
    ...over,
  });
  return v;
}

/** A ready, publishable video through the real admin flow pieces (marker + poster + both languages). */
export function seedReady(k: LibraryKit, slug: string, over: Record<string, unknown> = {}) {
  const v = k.repo.seedVideo({
    slug,
    titleEn: 'T',
    titleHi: 'ट',
    descriptionEn: 'd',
    descriptionHi: 'व',
    status: 'ready',
    durationSeconds: 600,
    posterKey: 'library/x/poster-abcd1234.jpg',
    sourceKey: `library-src/x/source.mp4`,
    ...over,
  });
  k.repo.seedMarkers(v.id, [
    {
      kind: 'step',
      startMs: 0,
      endMs: null,
      textHi: null,
      textEn: null,
      transliteration: null,
      titleHi: 'आरंभ',
      titleEn: 'Begin',
    },
  ]);
  return v;
}

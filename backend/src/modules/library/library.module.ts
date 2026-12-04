import { Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { JobQueue } from '../../queue/job-queue.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { PublicCacheInterceptor } from '../catalog/public-cache.interceptor.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { LibraryAdminController } from './library-admin.controller.js';
import { LibraryAdminService } from './library-admin.service.js';
import { LIBRARY_CONFIG, libraryConfigFromEnv, type LibraryConfig } from './library-config.js';
import { LibraryDataModule } from './library-data.module.js';
import { LibraryJobsService } from './library-jobs.service.js';
import { LibraryPublicController } from './library-public.controller.js';
import { LibraryPublicService } from './library-public.service.js';
import { LibraryViewerController } from './library-viewer.controller.js';
import { LibraryViewerService } from './library-viewer.service.js';
import { LibraryHandlers } from './library.handlers.js';
import { OptionalUserResolver } from './optional-user.js';
import {
  LIBRARY_STORAGE,
  NotConfiguredLibraryStorage,
  type LibraryStorage,
} from './storage/library-storage.js';
import { R2LibraryStorage } from './storage/r2-library-storage.js';
import {
  CloudflareStreamAdmin,
  CloudflareStreamProvider,
  STREAM_ADMIN,
  STREAM_CONFIG,
  streamConfigFromEnv,
  type StreamConfig,
} from './stream/cloudflare-stream.js';
import { R2StreamProvider, STREAM_PROVIDERS } from './stream/stream-provider.js';
import { createTranscodeQueue, TRANSCODE_QUEUE } from './transcode-queue.js';

export function createLibraryStorage(env: Env): LibraryStorage {
  if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.LIBRARY_BUCKET) {
    return new R2LibraryStorage(
      env.R2_ACCOUNT_ID,
      env.R2_ACCESS_KEY_ID,
      env.R2_SECRET_ACCESS_KEY,
      env.LIBRARY_BUCKET,
    );
  }
  new Logger('LibraryModule').warn(
    'LIBRARY_BUCKET / R2_* not set: library uploads and playback answer 503 LIBRARY_NOT_CONFIGURED',
  );
  return new NotConfiguredLibraryStorage();
}

/**
 * The recorded library (slice 8b): public list/detail/related, viewer playback authorisation + progress + bookmarks,
 * admin CRUD with direct-to-R2 upload and the transcode queue. Premium gating goes through the `ENTITLEMENT_SERVICE`
 * token only (modules/library/entitlement.ts); `SubscriptionsModule` (slice 8c) provides the real one and is imported here.
 * The transcode runs in `src/transcoder`, not in this process.
 */
@Module({
  imports: [LibraryDataModule, IdentityDataModule, AuthModule, SubscriptionsModule],
  controllers: [LibraryPublicController, LibraryViewerController, LibraryAdminController],
  providers: [
    { provide: LIBRARY_CONFIG, inject: [ENV], useFactory: libraryConfigFromEnv },
    { provide: LIBRARY_STORAGE, inject: [ENV], useFactory: createLibraryStorage },
    { provide: STREAM_CONFIG, inject: [ENV], useFactory: streamConfigFromEnv },
    {
      provide: STREAM_ADMIN,
      inject: [STREAM_CONFIG],
      useFactory: (cfg: StreamConfig) => new CloudflareStreamAdmin(cfg),
    },
    {
      // Cloudflare Stream first (only premium videos with a linked uid, only when enabled), then the R2 path.
      provide: STREAM_PROVIDERS,
      inject: [STREAM_CONFIG, LIBRARY_CONFIG],
      useFactory: (stream: StreamConfig, lib: LibraryConfig) => [
        new CloudflareStreamProvider(stream),
        new R2StreamProvider(lib),
      ],
    },
    { provide: TRANSCODE_QUEUE, inject: [ENV], useFactory: createTranscodeQueue },
    LibraryPublicService,
    LibraryViewerService,
    LibraryAdminService,
    LibraryJobsService,
    LibraryHandlers,
    OptionalUserResolver,
    PublicCacheInterceptor,
    AdminAuditInterceptor,
  ],
  // The worker module registers LibraryHandlers (src/workers/workers.module.ts).
  exports: [LibraryHandlers, LibraryDataModule, LIBRARY_STORAGE],
})
export class LibraryModule implements OnApplicationShutdown {
  constructor(@Inject(TRANSCODE_QUEUE) private readonly queue: JobQueue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}

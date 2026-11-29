import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { LiveVideoAdminService } from './live-video-admin.service.js';
import { LiveVideoDataModule } from './live-video-data.module.js';
import { LiveVideoHandlers } from './live-video.handlers.js';
import { LiveVideoJobs } from './live-video-jobs.service.js';
import {
  LiveKitWebhooksController,
  LiveVideoAdminController,
  LiveVideoController,
  PanditLiveVideoController,
} from './live-video.controllers.js';
import { LiveVideoService } from './live-video.service.js';
import { LIVEKIT_SERVER_API, createLiveKitServerApi } from './livekit-api.js';
import { LiveKitWebhookService } from './livekit-webhook.service.js';
import { RECORDING_STORAGE, createRecordingStorage } from './recording-storage.js';

/**
 * Live video puja (slice 8a): the join window and video token, the pre-call network hint, dual recording consent, the LiveKit
 * server API client and webhook, the delayed room-open and retention jobs, and the admin view. Uses the Phase 6 realtime
 * services (booking access, rate limiter, pandit directory) through the global `RealtimeModule`.
 */
@Module({
  imports: [LiveVideoDataModule, BookingsModule, IdentityDataModule, AuthModule],
  controllers: [
    LiveVideoController,
    PanditLiveVideoController,
    LiveKitWebhooksController,
    LiveVideoAdminController,
  ],
  providers: [
    {
      provide: LIVEKIT_SERVER_API,
      inject: [ENV],
      useFactory: (env: Env) => createLiveKitServerApi(env),
    },
    {
      provide: RECORDING_STORAGE,
      inject: [ENV],
      useFactory: (env: Env) => createRecordingStorage(env),
    },
    LiveVideoService,
    LiveKitWebhookService,
    LiveVideoAdminService,
    LiveVideoJobs,
    LiveVideoHandlers,
    AdminAuditInterceptor,
  ],
  // The worker module registers LiveVideoHandlers (src/workers/workers.module.ts).
  exports: [LiveVideoDataModule, LiveVideoHandlers, LiveVideoService],
})
export class LiveVideoModule {}

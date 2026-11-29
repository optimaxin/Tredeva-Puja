import { Module } from '@nestjs/common';
import { DrizzleLiveVideoRepository } from './drizzle/drizzle-live-video.repository.js';
import { LIVE_VIDEO_REPOSITORY } from './live-video.repository.js';

/** Persistence for live sessions, bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: LIVE_VIDEO_REPOSITORY, useClass: DrizzleLiveVideoRepository }],
  exports: [LIVE_VIDEO_REPOSITORY],
})
export class LiveVideoDataModule {}

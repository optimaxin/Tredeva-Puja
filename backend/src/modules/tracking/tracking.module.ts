import {
  Global,
  Inject,
  Module,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { JOB_QUEUE, type JobQueue } from '../../queue/job-queue.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { TransitionObservers } from '../bookings/transition-observers.js';
import { InboundRegistry } from '../realtime/inbound.js';
import { CLIENT_EVENT } from '../realtime/realtime.constants.js';
import { DrizzleTrackingSummaryRepository } from './drizzle/drizzle-tracking-summary.repository.js';
import { BOOKING_DETAIL_EXTRAS } from '../bookings/booking-detail-extras.js';
import { RealtimeDetailExtras } from './detail-extras.js';
import { EtaService } from './eta.service.js';
import { pingSchema } from './ping.schema.js';
import { STALE_AFTER_MS, STALE_SWEEP_EVERY_MS, STALE_SWEEP_JOB } from './tracking.constants.js';
import { PanditLocationsController } from './tracking.controller.js';
import { TrackingService } from './tracking.service.js';
import { TRACKING_SUMMARY_REPOSITORY } from './tracking-summary.repository.js';

/** `tracking.ping` over the socket, ETA + geofence, the stale sweep job and the completion summary. */
@Global()
@Module({
  imports: [BookingsModule],
  controllers: [PanditLocationsController],
  providers: [
    { provide: TRACKING_SUMMARY_REPOSITORY, useClass: DrizzleTrackingSummaryRepository },
    EtaService,
    TrackingService,
    { provide: BOOKING_DETAIL_EXTRAS, useClass: RealtimeDetailExtras },
  ],
  exports: [TrackingService, EtaService, TRACKING_SUMMARY_REPOSITORY, BOOKING_DETAIL_EXTRAS],
})
export class TrackingModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly tracking: TrackingService,
    private readonly registry: InboundRegistry,
    private readonly observers: TransitionObservers,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      event: CLIENT_EVENT.trackingPing,
      schema: pingSchema,
      // The pandit app pings every ~5 s; the service drops anything closer than 2 s, this only bounds abuse.
      limit: { max: 60, windowMs: 60_000 },
      handle: (ctx, ping) => this.tracking.handlePing(ctx.user, ping),
    });
    this.observers.register((n) => this.tracking.onTransition(n));
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queue.process(STALE_SWEEP_JOB, async () => {
      await this.tracking.sweepStale(STALE_AFTER_MS);
    });
    if (this.env.WORKERS_ENABLED) await this.queue.repeat(STALE_SWEEP_JOB, STALE_SWEEP_EVERY_MS);
  }
}

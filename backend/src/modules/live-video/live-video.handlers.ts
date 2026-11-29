import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { OUTBOX_TOPIC, RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { LiveVideoJobs } from './live-video-jobs.service.js';

/** The fan-out job of `booking.confirmed` (listed in FANOUT_JOBS in src/workers/outbox-topics.ts). */
export const LIVE_ON_CONFIRMED_JOB = 'live.on-confirmed';

interface BookingJob {
  bookingId: string;
}

/** Queue handlers of slice 8a (registered by `WorkersModule`). The outbox topics become queue jobs of the same name. */
@Injectable()
export class LiveVideoHandlers implements WorkerRegistrar {
  constructor(private readonly jobs: LiveVideoJobs) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<BookingJob>(
      LIVE_ON_CONFIRMED_JOB,
      counted(LIVE_ON_CONFIRMED_JOB, (d) => this.jobs.onConfirmed(d.bookingId)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.liveOpenRoom,
      counted(OUTBOX_TOPIC.liveOpenRoom, (d, job) => this.jobs.openRoom(d.bookingId, job)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.liveStartRecording,
      counted(OUTBOX_TOPIC.liveStartRecording, (d, job) =>
        this.jobs.startRecording(d.bookingId, job),
      ),
    );
    queue.process<object>(
      SCHEDULED_JOB.liveRetention,
      counted(SCHEDULED_JOB.liveRetention, async () => void (await this.jobs.retention())),
    );
  }

  /** The hourly retention pass, next to the other scheduled passes (same switch: on outside dev unless RECONCILIATION_ENABLED). */
  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.liveRetention, RECONCILE_EVERY_MS);
  }
}

import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { OUTBOX_TOPIC, RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { ReviewsJobs } from './reviews-jobs.service.js';

interface BookingJob {
  bookingId: string;
}

/** Queue handlers of slice 9a (registered by `WorkersModule`). The outbox topics become queue jobs of the same name. */
@Injectable()
export class ReviewsHandlers implements WorkerRegistrar {
  constructor(private readonly jobs: ReviewsJobs) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<BookingJob>(
      OUTBOX_TOPIC.reviewRequest,
      counted(OUTBOX_TOPIC.reviewRequest, async (d) => void (await this.jobs.send(d.bookingId, 'request'))),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.reviewReminder,
      counted(OUTBOX_TOPIC.reviewReminder, async (d) => void (await this.jobs.send(d.bookingId, 'reminder'))),
    );
    queue.process<object>(
      SCHEDULED_JOB.reviewsReconcile,
      counted(SCHEDULED_JOB.reviewsReconcile, async () => void (await this.jobs.reconcile())),
    );
  }

  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.reviewsReconcile, RECONCILE_EVERY_MS);
  }
}

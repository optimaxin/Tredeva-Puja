import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { LibraryJobsService } from './library-jobs.service.js';

/** Queue handlers of slice 8b (registered by `WorkersModule`). The transcode itself runs in `src/transcoder`, not here. */
@Injectable()
export class LibraryHandlers implements WorkerRegistrar {
  constructor(private readonly jobs: LibraryJobsService) {}

  register(ctx: WorkerRegistrationContext): void {
    ctx.queue.process<object>(
      SCHEDULED_JOB.libraryReconcile,
      ctx.counted(SCHEDULED_JOB.libraryReconcile, async () => void (await this.jobs.reconcile())),
    );
  }

  /** Hourly, next to the other reconciles (same switch: on outside dev unless RECONCILIATION_ENABLED). */
  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.libraryReconcile, RECONCILE_EVERY_MS);
  }
}

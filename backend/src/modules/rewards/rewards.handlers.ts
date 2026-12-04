import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { REWARDS_RECONCILE_EVERY_MS } from './constants.js';
import { RewardsCompletionService } from './rewards-completion.service.js';

/** Queue handler of slice 9d (registered by `WorkersModule`): the nightly `rewards.reconcile`. Idempotent. */
@Injectable()
export class RewardsHandlers implements WorkerRegistrar {
  constructor(private readonly completion: RewardsCompletionService) {}

  register(ctx: WorkerRegistrationContext): void {
    ctx.queue.process<object>(
      SCHEDULED_JOB.rewardsReconcile,
      ctx.counted(
        SCHEDULED_JOB.rewardsReconcile,
        async () => void (await this.completion.reconcile()),
      ),
    );
  }

  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.rewardsReconcile, REWARDS_RECONCILE_EVERY_MS);
  }
}

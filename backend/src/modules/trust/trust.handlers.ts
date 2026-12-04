import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { PenaltyService } from './penalty.service.js';
import { TrustAnomalyService } from './trust-anomaly.service.js';

export const TRUST_ANOMALIES_EVERY_MS = 86_400_000;

/** Queue handlers of slice 9c (registered by `WorkersModule`): the nightly anomaly jobs and the penalty effects reconcile. */
@Injectable()
export class TrustHandlers implements WorkerRegistrar {
  constructor(
    private readonly anomalies: TrustAnomalyService,
    private readonly penalties: PenaltyService,
  ) {}

  register(ctx: WorkerRegistrationContext): void {
    ctx.queue.process<object>(
      SCHEDULED_JOB.trustAnomalies,
      ctx.counted(SCHEDULED_JOB.trustAnomalies, async () => void (await this.anomalies.run())),
    );
    ctx.queue.process<object>(
      SCHEDULED_JOB.trustPenaltiesReconcile,
      ctx.counted(SCHEDULED_JOB.trustPenaltiesReconcile, async () => void (await this.penalties.reconcile())),
    );
  }

  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.trustAnomalies, TRUST_ANOMALIES_EVERY_MS);
    await queue.repeat(SCHEDULED_JOB.trustPenaltiesReconcile, RECONCILE_EVERY_MS);
  }
}

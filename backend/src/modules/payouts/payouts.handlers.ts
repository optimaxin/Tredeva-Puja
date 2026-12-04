import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { OUTBOX_TOPIC, RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { PayoutAmbiguousError } from './errors.js';
import { PayoutsService } from './payouts.service.js';

/**
 * Queue handlers of slice 9b (registered by `WorkersModule`). All idempotent (the queue delivers at least once):
 * `earning.create` and `payout.release-hold` (outbox topics), `payout.send` (outbox, one per payout of an approved batch),
 * the hourly `payouts.weekly-batch` (acts only on an IST Monday >= 10:00) and `payouts.reconcile`.
 */
@Injectable()
export class PayoutsHandlers implements WorkerRegistrar {
  constructor(private readonly payouts: PayoutsService) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<{ bookingId: string }>(
      OUTBOX_TOPIC.earningCreate,
      counted(
        OUTBOX_TOPIC.earningCreate,
        async (d) => void (await this.payouts.createEarning(d.bookingId)),
      ),
    );
    queue.process<{ earningId: string }>(
      OUTBOX_TOPIC.payoutReleaseHold,
      counted(
        OUTBOX_TOPIC.payoutReleaseHold,
        async (d) => void (await this.payouts.releaseHold(d.earningId)),
      ),
    );
    queue.process<{ payoutId: string }>(
      OUTBOX_TOPIC.payoutSend,
      counted(OUTBOX_TOPIC.payoutSend, async (d, job) => {
        try {
          await this.payouts.sendPayout(d.payoutId);
        } catch (err) {
          // After the last try the outcome is still unknown: the payout stays `sending` for an admin (same-key retry).
          if (job.isFinalAttempt && err instanceof PayoutAmbiguousError) {
            this.payouts.reportStuck(d.payoutId, err);
            return;
          }
          throw err;
        }
      }),
    );
    queue.process<object>(
      SCHEDULED_JOB.payoutsWeeklyBatch,
      counted(
        SCHEDULED_JOB.payoutsWeeklyBatch,
        async () => void (await this.payouts.weeklyBatch()),
      ),
    );
    queue.process<object>(
      SCHEDULED_JOB.payoutsReconcile,
      counted(SCHEDULED_JOB.payoutsReconcile, async () => void (await this.payouts.reconcile())),
    );
  }

  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.payoutsWeeklyBatch, RECONCILE_EVERY_MS);
    await queue.repeat(SCHEDULED_JOB.payoutsReconcile, RECONCILE_EVERY_MS);
  }
}

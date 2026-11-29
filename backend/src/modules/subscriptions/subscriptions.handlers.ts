import { Injectable } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { OUTBOX_TOPIC, RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { SubscriptionReceiptService } from './subscription-receipt.service.js';
import { SubscriptionSyncService } from './subscription-sync.service.js';

interface ChargeJob {
  chargeId: string;
}

/**
 * Queue handlers of slice 8c (registered by `WorkersModule`): the receipt e-mail of a recurring charge (an outbox topic
 * that becomes a job of the same name) and the hourly `subscriptions.reconcile`. Both are idempotent: the queue delivers at
 * least once.
 */
@Injectable()
export class SubscriptionsHandlers implements WorkerRegistrar {
  constructor(
    private readonly receipts: SubscriptionReceiptService,
    private readonly sync: SubscriptionSyncService,
  ) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<ChargeJob>(
      OUTBOX_TOPIC.subscriptionReceipt,
      counted(OUTBOX_TOPIC.subscriptionReceipt, (d) => this.receipts.send(d.chargeId)),
    );
    queue.process<object>(
      SCHEDULED_JOB.subscriptionsReconcile,
      counted(SCHEDULED_JOB.subscriptionsReconcile, async () => void (await this.sync.reconcile())),
    );
  }

  /** The hourly pass, next to the Phase 5, chadawa and temple-puja ones (same switch: on outside dev unless RECONCILIATION_ENABLED). */
  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.subscriptionsReconcile, RECONCILE_EVERY_MS);
  }
}

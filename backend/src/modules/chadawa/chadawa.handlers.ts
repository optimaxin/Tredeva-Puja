import { Injectable } from '@nestjs/common';
import { OUTBOX_TOPIC, RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { JobQueue } from '../../queue/job-queue.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { ChadawaReceiptService } from './chadawa-receipt.service.js';
import { ChadawaReconciliationService } from './chadawa-reconciliation.service.js';
import { ChadawaTransferService } from './chadawa-transfer.service.js';

interface TransactionJob {
  transactionId: string;
  force?: boolean;
}

/**
 * Queue handlers of slice 7a. The outbox topics become queue jobs of the same name (the drainer does that); all handlers
 * are idempotent (the queue delivers at least once).
 */
@Injectable()
export class ChadawaHandlers implements WorkerRegistrar {
  constructor(
    private readonly receipts: ChadawaReceiptService,
    private readonly transfers: ChadawaTransferService,
    private readonly reconciliation: ChadawaReconciliationService,
  ) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<TransactionJob>(
      OUTBOX_TOPIC.chadawaReceipt,
      counted(
        OUTBOX_TOPIC.chadawaReceipt,
        async (d) => void (await this.receipts.generate(d.transactionId)),
      ),
    );
    queue.process<TransactionJob>(
      OUTBOX_TOPIC.chadawaReceiptEmail,
      counted(OUTBOX_TOPIC.chadawaReceiptEmail, (d) =>
        this.receipts.email(d.transactionId, d.force === true),
      ),
    );
    queue.process<TransactionJob>(
      OUTBOX_TOPIC.chadawaTransferSync,
      counted(OUTBOX_TOPIC.chadawaTransferSync, (d) => this.transfers.sync(d.transactionId)),
    );
    queue.process<object>(
      SCHEDULED_JOB.templesReconcile,
      counted(SCHEDULED_JOB.templesReconcile, async () => void (await this.reconciliation.run())),
    );
  }

  /** The hourly pass, next to the Phase 5 reconciliation (same switch: on outside dev unless RECONCILIATION_ENABLED). */
  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.templesReconcile, RECONCILE_EVERY_MS);
  }
}

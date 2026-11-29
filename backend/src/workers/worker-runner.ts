import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';
import { DbService } from '../db/db.module.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { PaymentWebhookProcessor } from '../modules/bookings/payments/payment-webhook.processor.js';
import { PROCESS_WEBHOOK_JOB } from '../modules/bookings/payments/payment-webhook.service.js';
import { JOB_QUEUE, type JobHandler, type JobQueue } from '../queue/job-queue.js';
import { BookingExpiryHandlers } from './booking-expiry.handlers.js';
import { OpsHandlers } from './ops.handlers.js';
import { OutboxDrainer } from './outbox-drainer.js';
import { WORKER_REGISTRARS, type WorkerRegistrar } from './worker-registrar.js';
import {
  OUTBOX_TOPIC,
  RECONCILE_EVERY_MS,
  REFUND_POLL_EVERY_MS,
  SCHEDULED_JOB,
} from './outbox-topics.js';

/** Counts every failed run of a job (the queue retries; the metric counts each failure). */
export function counted<T>(
  metrics: MetricsService,
  job: string,
  handler: JobHandler<T>,
): JobHandler<T> {
  return async (data, ctx) => {
    try {
      await handler(data, ctx);
    } catch (err) {
      metrics.queueJobFailures.inc({ job });
      throw err;
    }
  };
}

interface BookingJob {
  bookingId: string;
}
interface WebhookJob {
  eventId: string;
}

/**
 * Starts background work inside this process when WORKERS_ENABLED (default true): registers every job handler, starts
 * the queue consumer and the outbox drainer. With WORKERS_ENABLED=false the process only enqueues; run
 * `node dist/workers/main.js` elsewhere to do the work.
 */
@Injectable()
export class WorkerRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Workers');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly db: DbService,
    private readonly metrics: MetricsService,
    private readonly webhooks: PaymentWebhookProcessor,
    private readonly expiry: BookingExpiryHandlers,
    private readonly drainer: OutboxDrainer,
    private readonly ops: OpsHandlers,
    /** Job handlers of later slices (Phase 6: dispatch, notifications, ...), see worker-registrar.ts. */
    @Optional() @Inject(WORKER_REGISTRARS) private readonly registrars: WorkerRegistrar[] = [],
  ) {}

  register(): void {
    const q = this.queue;
    const m = this.metrics;
    q.process<WebhookJob>(
      PROCESS_WEBHOOK_JOB,
      counted(m, PROCESS_WEBHOOK_JOB, (d, ctx) => this.webhooks.run(d.eventId, ctx)),
    );
    q.process<BookingJob>(
      OUTBOX_TOPIC.expireQuote,
      counted(m, OUTBOX_TOPIC.expireQuote, (d) => this.expiry.expireQuote(d.bookingId)),
    );
    q.process<BookingJob>(
      OUTBOX_TOPIC.expireOrder,
      counted(m, OUTBOX_TOPIC.expireOrder, (d) => this.expiry.expireOrder(d.bookingId)),
    );
    const o = this.ops;
    q.process<{ refundId?: string }>(
      OUTBOX_TOPIC.refundProcess,
      counted(m, OUTBOX_TOPIC.refundProcess, (d, ctx) => o.refundProcess(d, ctx)),
    );
    q.process<BookingJob>(
      OUTBOX_TOPIC.invoiceGenerate,
      counted(m, OUTBOX_TOPIC.invoiceGenerate, (d) => o.invoiceGenerate(d)),
    );
    q.process<BookingJob>(
      OUTBOX_TOPIC.invoiceEmail,
      counted(m, OUTBOX_TOPIC.invoiceEmail, (d) => o.invoiceEmail(d)),
    );
    q.process<{ refundId: string }>(
      OUTBOX_TOPIC.creditNoteGenerate,
      counted(m, OUTBOX_TOPIC.creditNoteGenerate, (d) => o.creditNoteGenerate(d)),
    );
    q.process<{ creditNoteId: string }>(
      OUTBOX_TOPIC.creditNoteEmail,
      counted(m, OUTBOX_TOPIC.creditNoteEmail, (d) => o.creditNoteEmail(d)),
    );
    q.process<BookingJob>(
      OUTBOX_TOPIC.bookingConfirmed,
      counted(m, OUTBOX_TOPIC.bookingConfirmed, (d) => o.bookingConfirmed(d)),
    );
    q.process<{ refundId: string }>(
      OUTBOX_TOPIC.refundProcessedEmail,
      counted(m, OUTBOX_TOPIC.refundProcessedEmail, (d) => o.refundProcessedEmail(d)),
    );
    q.process<BookingJob>(
      OUTBOX_TOPIC.bookingCancelled,
      counted(m, OUTBOX_TOPIC.bookingCancelled, (d) => o.bookingCancelled(d)),
    );
    q.process<object>(
      SCHEDULED_JOB.refundPollStuck,
      counted(m, SCHEDULED_JOB.refundPollStuck, () => o.refundPollStuck()),
    );
    q.process<object>(
      SCHEDULED_JOB.reconcileHourly,
      counted(m, SCHEDULED_JOB.reconcileHourly, () => o.reconcile()),
    );
    for (const registrar of this.registrars) {
      registrar.register({ queue: q, counted: (job, handler) => counted(m, job, handler) });
    }
  }

  /** Repeatable jobs: the stuck-refund poll always, reconciliation unless RECONCILIATION_ENABLED=false (default off in dev). */
  private async schedule(): Promise<void> {
    await this.queue.repeat(SCHEDULED_JOB.refundPollStuck, REFUND_POLL_EVERY_MS);
    const reconcile = this.env.RECONCILIATION_ENABLED ?? this.env.APP_ENV !== 'dev';
    if (reconcile) {
      await this.queue.repeat(SCHEDULED_JOB.reconcileHourly, RECONCILE_EVERY_MS);
      for (const registrar of this.registrars) await registrar.schedule?.(this.queue);
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.env.WORKERS_ENABLED) {
      this.logger.log('WORKERS_ENABLED=false: this process only enqueues jobs');
      return;
    }
    this.register();
    await this.queue.start();
    if (!this.db.db) {
      this.logger.warn('No DATABASE_URL: the outbox drainer is not started (dev only)');
      return;
    }
    await this.schedule();
    this.drainer.start();
    this.logger.log('workers started (queue consumer + outbox drainer)');
  }

  onApplicationShutdown(): void {
    this.drainer.stop();
  }
}

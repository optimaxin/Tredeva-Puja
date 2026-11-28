import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';
import { MetricsService } from '../metrics/metrics.service.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../modules/bookings/repositories/bookings.repository.js';
import type { OutboxRecord } from '../modules/bookings/repositories/records.js';
import { JOB_QUEUE, type JobQueue } from '../queue/job-queue.js';
import {
  FANOUT_JOBS,
  HANDLED_OUTBOX_TOPICS,
  NOT_IMPLEMENTED_OUTBOX_TOPICS,
  OUTBOX_TOPIC,
  QUEUED_TOPIC_OPTIONS,
  outboxBackoffMs,
} from './outbox-topics.js';

const BATCH = 50;

/**
 * Moves due outbox rows to where they are handled. `tick()` selects `processed_at is null and available_at <= now()`
 * rows of the topics it owns with `for update skip locked` (several drainers can run, none takes another's row),
 * dispatches by topic, stamps `processed_at`, and on a throw records `attempts` + `last_error` and backs off.
 * Timer topics become queue jobs (job id = outbox row id, so a re-dispatch after a crash is de-duplicated).
 */
@Injectable()
export class OutboxDrainer implements OnModuleDestroy {
  private readonly logger = new Logger('OutboxDrainer');
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private lastErrorLog = 0;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly metrics: MetricsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  start(): void {
    if (this.timer) return;
    const pending = Object.keys(NOT_IMPLEMENTED_OUTBOX_TOPICS).join(', ') || 'none';
    this.logger.log(`outbox drainer started; not handled yet (left unprocessed): ${pending}`);
    this.timer = setInterval(() => void this.safeTick(), this.env.OUTBOX_POLL_INTERVAL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  onModuleDestroy(): void {
    this.stop();
  }

  private async safeTick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.tick();
    } catch (err) {
      // Database down or not configured: log at most once a minute, keep the loop alive.
      if (Date.now() - this.lastErrorLog > 60_000) {
        this.lastErrorLog = Date.now();
        this.logger.warn(`outbox tick failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      this.busy = false;
    }
  }

  async tick(): Promise<{ processed: number; failed: number }> {
    const result = await this.repo.drainOutbox(
      HANDLED_OUTBOX_TOPICS,
      BATCH,
      (row) => this.dispatch(row),
      outboxBackoffMs,
    );
    const stats = await this.repo.outboxStats(HANDLED_OUTBOX_TOPICS);
    this.metrics.outboxLagSeconds.set(stats.oldestDueSeconds);
    this.metrics.outboxDue.set(stats.due);
    return result;
  }

  private async dispatch(row: OutboxRecord): Promise<void> {
    if (row.topic === OUTBOX_TOPIC.amountMismatch) {
      // For ops, not for a handler: the money arrived but not for the amount we asked. Never auto-fixed.
      Sentry.captureMessage('payment amount mismatch', {
        level: 'error',
        extra: { outboxId: row.id, ...row.payload },
      });
      this.logger.error(`payment amount mismatch: ${JSON.stringify(row.payload)}`);
      return;
    }
    const options = QUEUED_TOPIC_OPTIONS[row.topic];
    if (!options) throw new Error(`outbox topic ${row.topic} has no dispatcher`);
    await this.queue.add(row.topic, row.payload, { jobId: `outbox-${row.id}`, ...options });
    for (const job of FANOUT_JOBS[row.topic] ?? []) {
      await this.queue.add(job, row.payload, { jobId: `outbox-${row.id}-${job}`, ...options });
    }
  }
}

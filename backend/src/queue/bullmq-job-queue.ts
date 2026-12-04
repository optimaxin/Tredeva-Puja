import { Logger } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { JobHandler, JobOptions, JobQueue } from './job-queue.js';

export interface BullQueueOptions {
  connection: ConnectionOptions;
  /** One name per environment so dev and prod can never consume each other's jobs on a shared Redis. */
  prefix: string;
  queueName?: string;
  concurrency: number;
}

const REMOVE_ON_COMPLETE = { age: 3600, count: 1000 };
const REMOVE_ON_FAIL = { age: 7 * 24 * 3600 };

/** BullMQ forbids ':' in custom job ids. */
const safeId = (id: string) => id.replaceAll(':', '-');

/**
 * Jobs on Redis through BullMQ: one queue, one Worker that dispatches by job name. Retries, backoff, delays and
 * job-id de-duplication are BullMQ's. The Worker only exists after `start()`, so an API-only process (WORKERS_ENABLED
 * =false) can enqueue without consuming.
 */
export class BullMqJobQueue implements JobQueue {
  private readonly logger = new Logger('BullMqJobQueue');
  private readonly queue: Queue;
  private worker: Worker | null = null;
  private readonly handlers = new Map<string, JobHandler<never>>();

  constructor(private readonly opts: BullQueueOptions) {
    this.queue = new Queue(opts.queueName ?? 'tredeva-jobs', {
      connection: opts.connection,
      prefix: opts.prefix,
    });
    this.queue.on('error', (err) => this.logger.error(`queue error: ${err.message}`));
  }

  async add<T extends object>(name: string, data: T, opts: JobOptions = {}): Promise<void> {
    await this.queue.add(name, data, {
      delay: opts.delayMs,
      attempts: opts.attempts ?? 1,
      backoff: opts.backoff && { type: opts.backoff.type, delay: opts.backoff.delayMs },
      jobId: opts.jobId ? safeId(opts.jobId) : undefined,
      removeOnComplete: REMOVE_ON_COMPLETE,
      removeOnFail: REMOVE_ON_FAIL,
    });
  }

  async repeat(name: string, everyMs: number): Promise<void> {
    await this.queue.upsertJobScheduler(
      name,
      { every: everyMs },
      {
        name,
        data: {},
        opts: { attempts: 1, removeOnComplete: REMOVE_ON_COMPLETE, removeOnFail: REMOVE_ON_FAIL },
      },
    );
  }

  process<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler);
  }

  start(): Promise<void> {
    if (this.worker) return Promise.resolve();
    this.worker = new Worker(this.opts.queueName ?? 'tredeva-jobs', (job) => this.dispatch(job), {
      connection: this.opts.connection,
      prefix: this.opts.prefix,
      concurrency: this.opts.concurrency,
    });
    this.worker.on('error', (err) => this.logger.error(`worker error: ${err.message}`));
    return Promise.resolve();
  }

  private async dispatch(job: Job): Promise<void> {
    const handler = this.handlers.get(job.name);
    // Unknown names fail loudly (and retry/dead-letter) instead of being silently acknowledged.
    if (!handler) throw new Error(`no handler registered for job "${job.name}"`);
    const maxAttempts = job.opts.attempts ?? 1;
    const attempt = job.attemptsMade + 1;
    await handler(job.data as never, {
      name: job.name,
      attempt,
      maxAttempts,
      isFinalAttempt: attempt >= maxAttempts,
    });
  }

  async depth(): Promise<Record<string, number>> {
    return this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
  }

  async close(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
  }
}

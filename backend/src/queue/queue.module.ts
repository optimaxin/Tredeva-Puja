import {
  Global,
  Inject,
  Logger,
  Module,
  Optional,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { BullMqJobQueue } from './bullmq-job-queue.js';
import { InlineQueue } from './inline-queue.js';
import { JOB_QUEUE, type JobQueue } from './job-queue.js';
import { bullConnection } from './redis-connection.js';

/** BullMQ with REDIS_URL; the in-process queue only in APP_ENV=dev without Redis (staging/prod require REDIS_URL). */
export function createJobQueue(env: Env): JobQueue {
  if (env.REDIS_URL) {
    return new BullMqJobQueue({
      connection: bullConnection(env.REDIS_URL),
      prefix: `bull:${env.APP_ENV}`,
      concurrency: env.QUEUE_CONCURRENCY,
    });
  }
  if (env.APP_ENV !== 'dev') throw new Error('REDIS_URL is required for the job queue outside dev');
  new Logger('Queue').warn(
    'REDIS_URL not set: jobs run in-process and are lost on restart (dev only)',
  );
  return new InlineQueue();
}

@Global()
@Module({
  providers: [{ provide: JOB_QUEUE, inject: [ENV], useFactory: createJobQueue }],
  exports: [JOB_QUEUE],
})
export class QueueModule implements OnModuleInit, OnApplicationShutdown {
  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  onModuleInit(): void {
    const q = this.queue;
    if (this.metrics && q.depth) this.metrics.setQueueDepthSource(() => q.depth!());
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}

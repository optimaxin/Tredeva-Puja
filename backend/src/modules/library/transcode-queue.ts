import { Logger } from '@nestjs/common';
import { BullMqJobQueue } from '../../queue/bullmq-job-queue.js';
import { InlineQueue } from '../../queue/inline-queue.js';
import type { JobQueue } from '../../queue/job-queue.js';
import { bullConnection } from '../../queue/redis-connection.js';
import type { Env } from '../../config/env.schema.js';
import { TRANSCODE_QUEUE_NAME } from './constants.js';

/** Injection token of the ENQUEUE-ONLY queue the transcoder process consumes (`library-transcode`). */
export const TRANSCODE_QUEUE = Symbol('TRANSCODE_QUEUE');

/**
 * A BullMQ queue of its own (same Redis, same `bull:<APP_ENV>` prefix as the API queue, queue name `library-transcode`):
 * the API only adds jobs, it never calls `start()`, so the transcoder is the only consumer. Without REDIS_URL (dev only)
 * the job is dropped with a warning by the in-process queue: the `library_transcode_jobs` row stays `queued` and the
 * admin sees it.
 */
export function createTranscodeQueue(env: Env): JobQueue {
  if (env.REDIS_URL) {
    return new BullMqJobQueue({
      connection: bullConnection(env.REDIS_URL),
      prefix: `bull:${env.APP_ENV}`,
      queueName: TRANSCODE_QUEUE_NAME,
      concurrency: 1,
    });
  }
  new Logger('Library').warn(
    'REDIS_URL not set: transcode jobs are not delivered anywhere (dev only; run the transcoder against a Redis)',
  );
  return new InlineQueue();
}

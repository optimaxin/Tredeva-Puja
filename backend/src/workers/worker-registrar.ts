import type { JobHandler, JobQueue } from '../queue/job-queue.js';

/**
 * Extension point for Phase 6: a module that owns queue jobs provides an object with `register` and lists it in the
 * WORKER_REGISTRARS array provider (src/workers/workers.module.ts). `WorkerRunner.register()` calls each one, so the
 * runner's constructor does not change per slice. `counted` wraps a handler so every failed run moves
 * `queue_job_failures_total{job}`.
 */
export const WORKER_REGISTRARS = Symbol('WORKER_REGISTRARS');

export interface WorkerRegistrationContext {
  queue: JobQueue;
  counted<T>(job: string, handler: JobHandler<T>): JobHandler<T>;
}

export interface WorkerRegistrar {
  register(ctx: WorkerRegistrationContext): void;
  /** Optional: repeatable jobs of this registrar, called with the Phase 5 reconciliation switch (slice 7a). */
  schedule?(queue: JobQueue): Promise<void>;
}

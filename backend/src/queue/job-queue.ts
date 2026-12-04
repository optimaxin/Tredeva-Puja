/** Injection token for the job queue (BullMQ on Redis, or the in-process `InlineQueue` in dev without Redis). */
export const JOB_QUEUE = Symbol('JOB_QUEUE');

export interface BackoffOptions {
  type: 'exponential' | 'fixed';
  delayMs: number;
}

export interface JobOptions {
  /** Timers are delayed jobs, never `setTimeout` in application code. */
  delayMs?: number;
  /** Total tries including the first one (default 1). */
  attempts?: number;
  backoff?: BackoffOptions;
  /** Adding a job with the id of a job that is still queued or running is a no-op. */
  jobId?: string;
}

/** What a handler learns about the run it is in. `attempt` is 1-based. */
export interface JobContext {
  name: string;
  attempt: number;
  maxAttempts: number;
  isFinalAttempt: boolean;
}

export type JobHandler<T> = (data: T, ctx: JobContext) => Promise<void>;

export interface JobQueue {
  /** Enqueues a job. Rejects when the queue backend cannot be reached (callers must not swallow that). */
  add<T extends object>(name: string, data: T, opts?: JobOptions): Promise<void>;
  /** Registers the handler for a job name. Call before `start()`. One handler per name. */
  process<T>(name: string, handler: JobHandler<T>): void;
  /**
   * Runs job `name` every `everyMs` (a repeatable job: BullMQ job scheduler, or an interval in-process). Idempotent: calling
   * again with the same name replaces the schedule, so every replica may call it at start-up.
   */
  repeat(name: string, everyMs: number): Promise<void>;
  /** Begins consuming jobs (BullMQ: creates the Worker). A process that only enqueues never calls this. */
  start(): Promise<void>;
  /** Current job counts by state, for the queue_depth metric. Optional: the in-process queue has none. */
  depth?(): Promise<Record<string, number>>;
  close(): Promise<void>;
}

/** Delay before try number `attempt + 1`, after `attempt` failed tries (1-based). */
export function backoffDelay(backoff: BackoffOptions | undefined, attempt: number): number {
  if (!backoff) return 0;
  return backoff.type === 'fixed' ? backoff.delayMs : backoff.delayMs * 2 ** (attempt - 1);
}

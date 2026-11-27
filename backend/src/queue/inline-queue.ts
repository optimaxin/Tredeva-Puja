import { Logger } from '@nestjs/common';
import { backoffDelay, type JobHandler, type JobOptions, type JobQueue } from './job-queue.js';

type Timer = ReturnType<typeof setTimeout>;

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): Timer;
  clearTimeout(t: Timer): void;
}

const realScheduler: Scheduler = {
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clearTimeout: (t) => clearTimeout(t),
};

/**
 * Runs jobs inside this process: for local development without Redis only (the queue module refuses to build it
 * outside APP_ENV=dev). Same interface as the BullMQ queue, including attempts, backoff and job ids. Nothing is
 * persisted: a restart loses pending jobs, which is why staging/prod require Redis. Delays use plain timers.
 */
export class InlineQueue implements JobQueue {
  private readonly logger = new Logger('InlineQueue');
  private readonly handlers = new Map<string, JobHandler<never>>();
  private readonly active = new Set<string>();
  private readonly timers = new Set<Timer>();
  private readonly repeats = new Map<string, ReturnType<typeof setInterval>>();
  private readonly running = new Set<Promise<void>>();
  private closed = false;

  constructor(private readonly scheduler: Scheduler = realScheduler) {}

  process<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler);
  }

  start(): Promise<void> {
    return Promise.resolve();
  }

  add<T extends object>(name: string, data: T, opts: JobOptions = {}): Promise<void> {
    if (this.closed) return Promise.reject(new Error('queue is closed'));
    if (opts.jobId) {
      if (this.active.has(opts.jobId)) return Promise.resolve();
      this.active.add(opts.jobId);
    }
    this.schedule(name, data, opts, 1, opts.delayMs ?? 0);
    return Promise.resolve();
  }

  /** Dev only: a plain interval (the job body runs with no data). Replaces an earlier schedule of the same name. */
  repeat(name: string, everyMs: number): Promise<void> {
    if (this.closed) return Promise.reject(new Error('queue is closed'));
    const existing = this.repeats.get(name);
    if (existing) clearInterval(existing);
    const timer = setInterval(() => this.schedule(name, {}, {}, 1, 0), everyMs);
    timer.unref();
    this.repeats.set(name, timer);
    return Promise.resolve();
  }

  private schedule(name: string, data: object, opts: JobOptions, attempt: number, delay: number) {
    if (delay <= 0) {
      // Not inline in add(): the caller (e.g. the webhook request) must return before the work starts.
      this.launch(Promise.resolve().then(() => this.run(name, data, opts, attempt)));
      return;
    }
    const timer = this.scheduler.setTimeout(() => {
      this.timers.delete(timer);
      this.launch(this.run(name, data, opts, attempt));
    }, delay);
    this.timers.add(timer);
  }

  private launch(work: Promise<void>): void {
    const run: Promise<void> = work.finally(() => this.running.delete(run));
    this.running.add(run);
  }

  private async run(name: string, data: object, opts: JobOptions, attempt: number): Promise<void> {
    const handler = this.handlers.get(name);
    const maxAttempts = opts.attempts ?? 1;
    if (!handler) {
      this.logger.warn(`no handler registered for job "${name}": dropped (WORKERS_ENABLED=false?)`);
      if (opts.jobId) this.active.delete(opts.jobId);
      return;
    }
    try {
      await handler(data as never, {
        name,
        attempt,
        maxAttempts,
        isFinalAttempt: attempt >= maxAttempts,
      });
      if (opts.jobId) this.active.delete(opts.jobId);
    } catch (err) {
      if (attempt >= maxAttempts) {
        this.logger.error(`job "${name}" failed after ${attempt} attempt(s): ${errMsg(err)}`);
        if (opts.jobId) this.active.delete(opts.jobId);
        return;
      }
      if (!this.closed) {
        this.schedule(name, data, opts, attempt + 1, backoffDelay(opts.backoff, attempt));
      }
    }
  }

  /** Test helper: waits for runs in flight (not for delayed timers). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
  }

  close(): Promise<void> {
    this.closed = true;
    for (const t of this.timers) this.scheduler.clearTimeout(t);
    this.timers.clear();
    for (const t of this.repeats.values()) clearInterval(t);
    this.repeats.clear();
    return this.idle();
  }
}

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

import {
  backoffDelay,
  type JobContext,
  type JobHandler,
  type JobOptions,
  type JobQueue,
} from '../../../queue/job-queue.js';

interface QueuedJob {
  seq: number;
  name: string;
  data: object;
  opts: JobOptions;
  dueAt: number;
  attempt: number;
  state: 'waiting' | 'done' | 'failed';
  lastError?: string;
}

/**
 * A JobQueue driven by a fake clock (tests only): `add` records the job with its due time, `runDue()` runs every job
 * whose time has come (retries with the job's backoff, job ids de-duplicate like BullMQ's). Nothing runs by itself.
 */
export class TestQueue implements JobQueue {
  readonly jobs: QueuedJob[] = [];
  private readonly handlers = new Map<string, JobHandler<never>>();
  private seq = 0;
  /** Reject the next `n` adds (to test a lost enqueue). */
  failAdds = 0;

  constructor(private readonly now: () => Date) {}

  process<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler as JobHandler<never>);
  }

  async add<T extends object>(name: string, data: T, opts: JobOptions = {}): Promise<void> {
    if (this.failAdds > 0) {
      this.failAdds--;
      throw new Error('queue unavailable');
    }
    if (opts.jobId && this.jobs.some((j) => j.opts.jobId === opts.jobId)) return;
    this.jobs.push({
      seq: ++this.seq,
      name,
      data,
      opts,
      dueAt: this.now().getTime() + (opts.delayMs ?? 0),
      attempt: 0,
      state: 'waiting',
    });
  }

  repeat(): Promise<void> {
    return Promise.resolve();
  }
  start(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }

  named(name: string): QueuedJob[] {
    return this.jobs.filter((j) => j.name === name);
  }
  pending(name?: string): QueuedJob[] {
    return this.jobs.filter((j) => j.state === 'waiting' && (!name || j.name === name));
  }

  /** Runs due jobs until none is due; returns how many job runs happened. */
  async runDue(limit = 200): Promise<number> {
    let runs = 0;
    for (; runs < limit; runs++) {
      const job = this.jobs
        .filter((j) => j.state === 'waiting' && j.dueAt <= this.now().getTime())
        .sort((a, b) => a.dueAt - b.dueAt || a.seq - b.seq)[0];
      if (!job) break;
      await this.run(job);
    }
    return runs;
  }

  private async run(job: QueuedJob): Promise<void> {
    const handler = this.handlers.get(job.name);
    if (!handler) {
      job.state = 'failed';
      job.lastError = `no handler for ${job.name}`;
      return;
    }
    job.attempt++;
    const max = job.opts.attempts ?? 1;
    const ctx: JobContext = {
      name: job.name,
      attempt: job.attempt,
      maxAttempts: max,
      isFinalAttempt: job.attempt >= max,
    };
    try {
      await handler(job.data as never, ctx);
      job.state = 'done';
    } catch (err) {
      job.lastError = err instanceof Error ? err.message : String(err);
      if (job.attempt >= max) job.state = 'failed';
      else job.dueAt = this.now().getTime() + backoffDelay(job.opts.backoff, job.attempt);
    }
  }
}

import { InlineQueue } from './inline-queue.js';
import { backoffDelay } from './job-queue.js';

describe('backoffDelay', () => {
  it('is exponential or fixed', () => {
    const exp = { type: 'exponential', delayMs: 1000 } as const;
    expect([1, 2, 3, 4].map((n) => backoffDelay(exp, n))).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffDelay({ type: 'fixed', delayMs: 500 }, 5)).toBe(500);
    expect(backoffDelay(undefined, 3)).toBe(0);
  });
});

describe('InlineQueue', () => {
  afterEach(() => vi.useRealTimers());

  it('runs a handler after add() returns, with the attempt context', async () => {
    const q = new InlineQueue();
    const seen: unknown[] = [];
    q.process<{ n: number }>('job', (d, ctx) => (seen.push([d.n, ctx]), Promise.resolve()));
    const added = q.add('job', { n: 1 });
    expect(seen).toHaveLength(0); // not inline in add()
    await added;
    await q.idle();
    expect(seen).toEqual([[1, { name: 'job', attempt: 1, maxAttempts: 1, isFinalAttempt: true }]]);
  });

  it('de-duplicates by job id while the job is queued or running, and frees the id afterwards', async () => {
    const q = new InlineQueue();
    const fn = vi.fn(() => Promise.resolve());
    q.process('job', fn);
    await q.add('job', {}, { jobId: 'same' });
    await q.add('job', {}, { jobId: 'same' });
    await q.idle();
    expect(fn).toHaveBeenCalledTimes(1);
    await q.add('job', {}, { jobId: 'same' });
    await q.idle();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('retries with backoff and marks the final attempt', async () => {
    vi.useFakeTimers();
    const q = new InlineQueue();
    const attempts: boolean[] = [];
    q.process('job', (_d, ctx) => {
      attempts.push(ctx.isFinalAttempt);
      return Promise.reject(new Error('nope'));
    });
    await q.add('job', {}, { attempts: 3, backoff: { type: 'exponential', delayMs: 1000 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toEqual([false]);
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts).toEqual([false, false, true]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(attempts).toHaveLength(3); // out of attempts: stops
  });

  it('honours delays with timers and drops pending timers on close', async () => {
    vi.useFakeTimers();
    const q = new InlineQueue();
    const fn = vi.fn(() => Promise.resolve());
    q.process('job', fn);
    await q.add('job', {}, { delayMs: 5000 });
    await q.add('job', {}, { delayMs: 9000 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(fn).toHaveBeenCalledTimes(1);
    await q.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fn).toHaveBeenCalledTimes(1);
    await expect(q.add('job', {})).rejects.toThrow('closed');
  });

  it('drops (does not crash on) a job nobody handles', async () => {
    const q = new InlineQueue();
    await q.add('orphan', {}, { jobId: 'o1' });
    await q.idle();
    await q.add('orphan', {}, { jobId: 'o1' }); // id was released
    await q.idle();
  });

  it('repeat() runs the job on an interval, replaces a schedule of the same name, and stops on close', async () => {
    vi.useFakeTimers();
    const q = new InlineQueue();
    const fn = vi.fn(() => Promise.resolve());
    q.process('tick', fn);
    await q.repeat('tick', 1000);
    await q.repeat('tick', 1000); // replaced, not doubled
    await vi.advanceTimersByTimeAsync(3000);
    expect(fn).toHaveBeenCalledTimes(3);
    await q.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

// BullMQ is mocked: NOTHING here talks to Redis. These tests prove how we call BullMQ (options, dispatch, attempts),
// not that Redis behaves.
const mocks = vi.hoisted(() => {
  const queueAdd = vi.fn(() => Promise.resolve());
  const queueClose = vi.fn(() => Promise.resolve());
  const upsertJobScheduler = vi.fn(() => Promise.resolve());
  const workerClose = vi.fn(() => Promise.resolve());
  const state: {
    processor?: (job: unknown) => Promise<void>;
    workerArgs?: unknown[];
    queueArgs?: unknown[];
  } = {};
  class Queue {
    constructor(...args: unknown[]) {
      state.queueArgs = args;
    }
    add = queueAdd;
    upsertJobScheduler = upsertJobScheduler;
    close = queueClose;
    on() {
      return this;
    }
  }
  class Worker {
    constructor(name: string, processor: (job: unknown) => Promise<void>, opts: unknown) {
      state.processor = processor;
      state.workerArgs = [name, opts];
    }
    close = workerClose;
    on() {
      return this;
    }
  }
  return { Queue, Worker, queueAdd, upsertJobScheduler, queueClose, workerClose, state };
});
vi.mock('bullmq', () => ({ Queue: mocks.Queue, Worker: mocks.Worker }));

import { BullMqJobQueue } from './bullmq-job-queue.js';
import { createJobQueue } from './queue.module.js';
import { InlineQueue } from './inline-queue.js';
import { bullConnection } from './redis-connection.js';
import { validateEnv } from '../config/env.js';

const make = () =>
  new BullMqJobQueue({ connection: { host: 'h', port: 1 }, prefix: 'bull:test', concurrency: 7 });

describe('BullMqJobQueue (mocked bullmq)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes delay, attempts, backoff and a ":"-free job id to BullMQ', async () => {
    const q = make();
    await q.add(
      'payment.process-webhook',
      { eventId: 'e' },
      {
        delayMs: 5000,
        attempts: 8,
        backoff: { type: 'exponential', delayMs: 15_000 },
        jobId: 'pwh:evt_1',
      },
    );
    expect(mocks.queueAdd).toHaveBeenCalledWith(
      'payment.process-webhook',
      { eventId: 'e' },
      expect.objectContaining({
        delay: 5000,
        attempts: 8,
        backoff: { type: 'exponential', delay: 15_000 },
        jobId: 'pwh-evt_1',
        removeOnComplete: expect.anything(),
        removeOnFail: expect.anything(),
      }),
    );
    expect(mocks.state.queueArgs?.[1]).toMatchObject({ prefix: 'bull:test' });
  });

  it('repeat() upserts one job scheduler per name (safe to call from every replica)', async () => {
    const q = make();
    await q.repeat('reconcile.hourly', 3_600_000);
    expect(mocks.upsertJobScheduler).toHaveBeenCalledWith(
      'reconcile.hourly',
      { every: 3_600_000 },
      expect.objectContaining({ name: 'reconcile.hourly', data: {} }),
    );
  });

  it('does not create a Worker until start(), then dispatches by job name with the attempt context', async () => {
    const q = make();
    const handler = vi.fn(() => Promise.resolve());
    q.process('a', handler);
    expect(mocks.state.processor).toBeUndefined();
    await q.start();
    await q.start(); // idempotent
    expect(mocks.state.workerArgs?.[1]).toMatchObject({ concurrency: 7, prefix: 'bull:test' });
    await mocks.state.processor!({
      name: 'a',
      data: { x: 1 },
      attemptsMade: 7,
      opts: { attempts: 8 },
    });
    expect(handler).toHaveBeenCalledWith(
      { x: 1 },
      { name: 'a', attempt: 8, maxAttempts: 8, isFinalAttempt: true },
    );
    await mocks.state.processor!({ name: 'a', data: {}, attemptsMade: 0, opts: { attempts: 8 } });
    expect(handler).toHaveBeenLastCalledWith(
      {},
      expect.objectContaining({ attempt: 1, isFinalAttempt: false }),
    );
  });

  it('fails (and so retries / dead-letters) a job nobody handles instead of acknowledging it', async () => {
    const q = make();
    await q.start();
    await expect(
      mocks.state.processor!({ name: 'ghost', data: {}, attemptsMade: 0, opts: {} }),
    ).rejects.toThrow('no handler');
  });

  it('propagates enqueue failures (Redis down) to the caller and closes both Worker and Queue', async () => {
    const q = make();
    mocks.queueAdd.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(q.add('a', {})).rejects.toThrow('ECONNREFUSED');
    await q.start();
    await q.close();
    expect(mocks.workerClose).toHaveBeenCalled();
    expect(mocks.queueClose).toHaveBeenCalled();
  });
});

describe('queue factory and connection', () => {
  it('builds BullMQ connection options from REDIS_URL with maxRetriesPerRequest null', () => {
    expect(bullConnection('redis://:s3cr%40t@cache.internal:6380/2')).toMatchObject({
      host: 'cache.internal',
      port: 6380,
      password: 's3cr@t',
      db: 2,
      maxRetriesPerRequest: null,
      tls: undefined,
    });
    expect(bullConnection('rediss://u:p@host')).toMatchObject({
      port: 6379,
      username: 'u',
      tls: {},
    });
  });

  it('uses BullMQ with REDIS_URL, the in-process queue in dev without it, and refuses that outside dev', () => {
    expect(createJobQueue(validateEnv({ REDIS_URL: 'redis://localhost:6379' }))).toBeInstanceOf(
      BullMqJobQueue,
    );
    expect(createJobQueue(validateEnv({}))).toBeInstanceOf(InlineQueue);
    const env = validateEnv({});
    expect(() => createJobQueue({ ...env, APP_ENV: 'staging' })).toThrow(/REDIS_URL/);
  });
});

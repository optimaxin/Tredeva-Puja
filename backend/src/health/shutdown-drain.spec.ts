import { validateEnv } from '../config/env.js';
import type { DbService } from '../db/db.module.js';
import { HealthService } from './health.service.js';
import { ShutdownDrain } from './shutdown-drain.js';

const up = { sql: Object.assign(() => Promise.resolve([]), {}) } as unknown as DbService;
const redis = { ping: () => Promise.resolve('PONG') } as never;

describe('ShutdownDrain + readiness', () => {
  afterEach(() => vi.useRealTimers());

  it('is ready until shutdown starts, then 503-style unavailable with draining=true', async () => {
    const drain = new ShutdownDrain(validateEnv({ APP_ENV: 'dev' }));
    const health = new HealthService(up, redis, drain);
    expect((await health.readiness()).status).toBe('ok');
    await drain.beforeApplicationShutdown('SIGTERM');
    const report = await health.readiness();
    expect(report.status).toBe('unavailable');
    expect(report.draining).toBe(true);
  });

  it('keeps the process serving for SHUTDOWN_DRAIN_MS before resolving', async () => {
    vi.useFakeTimers();
    const drain = new ShutdownDrain(validateEnv({ APP_ENV: 'dev', SHUTDOWN_DRAIN_MS: '5000' }));
    let done = false;
    const p = drain.beforeApplicationShutdown('SIGTERM').then(() => (done = true));
    expect(drain.draining).toBe(true);
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(done).toBe(true);
  });

  it('closes at once with the default 0', async () => {
    const drain = new ShutdownDrain(validateEnv({ APP_ENV: 'dev' }));
    await drain.beforeApplicationShutdown();
    expect(drain.draining).toBe(true);
  });

  it('a HealthService without a drain service behaves as before', async () => {
    const health = new HealthService(up, redis);
    expect((await health.readiness()).draining).toBeUndefined();
  });
});

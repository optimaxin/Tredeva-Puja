import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DbService } from '../db/db.module.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import { ShutdownDrain } from './shutdown-drain.js';

export const READINESS_TIMEOUT_MS = 1500;

export type CheckStatus = 'up' | 'down' | 'skipped';

export interface CheckResult {
  status: CheckStatus;
  latencyMs?: number;
  error?: string;
}

export interface ReadinessReport {
  status: 'ok' | 'unavailable';
  /** True once shutdown started: the instance is leaving and a load balancer should stop sending traffic. */
  draining?: true;
  checks: { database: CheckResult; redis: CheckResult };
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function run(fn: (() => Promise<unknown>) | null, timeoutMs: number): Promise<CheckResult> {
  if (!fn) return { status: 'skipped' };
  const started = performance.now();
  try {
    await withTimeout(fn(), timeoutMs);
    return { status: 'up', latencyMs: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : 'unknown error',
    };
  }
}

@Injectable()
export class HealthService {
  constructor(
    private readonly dbService: DbService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    @Optional() private readonly drain?: ShutdownDrain,
  ) {}

  /**
   * Ready only when every dependency answered. A dependency that is not configured
   * (APP_ENV=dev) is reported as "skipped" and counts as NOT ready.
   */
  async readiness(timeoutMs = READINESS_TIMEOUT_MS): Promise<ReadinessReport> {
    const draining = this.drain?.draining === true;
    const sql = this.dbService.sql;
    const redis = this.redis;
    const [database, redisCheck] = await Promise.all([
      run(sql ? () => sql`select 1` : null, timeoutMs),
      run(redis ? () => redis.ping() : null, timeoutMs),
    ]);
    const ok = !draining && database.status === 'up' && redisCheck.status === 'up';
    return {
      status: ok ? 'ok' : 'unavailable',
      ...(draining ? { draining: true as const } : {}),
      checks: { database, redis: redisCheck },
    };
  }
}

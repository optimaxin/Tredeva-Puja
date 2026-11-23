import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';

/** Provides `Redis | null`. Null when REDIS_URL is not configured (allowed in APP_ENV=dev only). */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

const CONNECT_WAIT_MS = 3000;

async function createRedis(env: Env): Promise<Redis | null> {
  const logger = new Logger('Redis');
  if (!env.REDIS_URL) {
    logger.warn('REDIS_URL not set: running without Redis (allowed only in APP_ENV=dev)');
    return null;
  }
  const client = new Redis(env.REDIS_URL, {
    // Fail fast instead of queueing commands forever while Redis is down.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  let lastError = 0;
  client.on('error', (err: Error) => {
    // ioredis emits on every failed reconnect; throttle to one line per 30 s.
    const now = Date.now();
    if (now - lastError > 30_000) {
      lastError = now;
      logger.error(`Redis error: ${err.message}`);
    }
  });
  // Do not block boot on a slow/unavailable Redis: readiness will report it.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, CONNECT_WAIT_MS);
    client.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  return client;
}

@Global()
@Module({
  providers: [{ provide: REDIS_CLIENT, inject: [ENV], useFactory: createRedis }],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis | null) {}

  async onApplicationShutdown(): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}

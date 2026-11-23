import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { REDIS_CLIENT } from '../../redis/redis.module.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

/**
 * Global rate limit per client IP. Uses Redis when configured (shared across API replicas),
 * otherwise the in-memory default (dev only). Health and metrics are @SkipThrottle().
 * Sensitive endpoints (auth, payments) should add a stricter @Throttle() in later phases.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ENV, REDIS_CLIENT],
      useFactory: (env: Env, redis: Redis | null) => ({
        throttlers: [
          { name: 'default', ttl: env.RATE_LIMIT_TTL_SECONDS * 1000, limit: env.RATE_LIMIT_MAX },
        ],
        storage: redis ? new RedisThrottlerStorage(redis) : undefined,
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppThrottlerModule {}

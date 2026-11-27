import type { ConnectionOptions } from 'bullmq';

/**
 * BullMQ needs its own connections (blocking commands) with `maxRetriesPerRequest: null`, so it cannot share the
 * API's REDIS_CLIENT. Built from REDIS_URL so there is still ONE place that says where Redis is.
 */
export function bullConnection(redisUrl: string): ConnectionOptions {
  const url = new URL(redisUrl);
  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined;
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: Number.isInteger(db) ? db : undefined,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  };
}

import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import { resolveVersion } from '../common/app-info.js';
import { initSentry } from '../common/sentry/sentry.js';
import { EnvValidationError, loadEnv } from '../config/env.js';
import { RealtimeGateway } from '../modules/realtime/realtime.gateway.js';

/**
 * Split-process option: the same application graph WITHOUT an HTTP listener, with workers forced on. Run it next to API
 * replicas that have WORKERS_ENABLED=false. Its own /metrics is not exposed (no HTTP): scrape the API for webhook
 * counters, and rely on logs + Sentry for worker failures. Start with `npm run start:worker`.
 */
async function bootstrap(): Promise<void> {
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
  process.env.WORKERS_ENABLED = 'true';

  let env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof EnvValidationError) {
      console.error(`\n${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
  initSentry(env, resolveVersion(env));
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  // Job handlers emit realtime events (booking status, offers, chat timers). This process has no HTTP server, so without an
  // emit-only socket server on the Redis adapter every such emit would be dropped. Needs Redis (a split worker needs it anyway).
  if (env.REDIS_URL) await app.get(RealtimeGateway, { strict: false }).attachEmitOnly();
  app.get(Logger).log(`Worker process running (APP_ENV=${env.APP_ENV})`, 'Workers');
}

await bootstrap();

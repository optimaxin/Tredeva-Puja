import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { resolveVersion } from './common/app-info.js';
import { initSentry } from './common/sentry/sentry.js';
import { EnvValidationError, loadEnv } from './config/env.js';

async function bootstrap(): Promise<void> {
  // Local convenience only; real environments inject variables. Never overrides existing vars.
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) {
    process.loadEnvFile('.env');
  }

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

  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  await configureApp(app, env);
  await app.listen(env.PORT, '0.0.0.0');
  app.get(Logger).log(`API listening on :${env.PORT} (APP_ENV=${env.APP_ENV})`, 'Bootstrap');
}

await bootstrap();

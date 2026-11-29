import { existsSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../db/schema/index.js';
import { DrizzleLibraryRepository } from '../modules/library/drizzle/drizzle-library.repository.js';
import { TRANSCODE_JOB, TRANSCODE_QUEUE_NAME } from '../modules/library/constants.js';
import { R2LibraryStorage } from '../modules/library/storage/r2-library-storage.js';
import { BullMqJobQueue } from '../queue/bullmq-job-queue.js';
import { bullConnection } from '../queue/redis-connection.js';
import { loadTranscoderEnv, TranscoderEnvError } from './env.js';
import { transcodeVideo } from './pipeline.js';
import { SpawnRunner } from './runner.js';
import { handleTranscodeJob } from './transcode-handler.js';

/**
 * The ffmpeg worker (docs/PHASE8_CONTRACT.md, decision 8): its own process and image, NOT part of the API or the Render web
 * service. It consumes the BullMQ queue `library-transcode` (concurrency 1 by default, 3 attempts with backoff set by the
 * API), reads and writes the same database and the same R2 bucket, and never publishes. `npm run transcoder:start`.
 */
async function main(): Promise<void> {
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
  const log = new Logger('Transcoder');

  let env;
  try {
    env = loadTranscoderEnv();
  } catch (err) {
    if (err instanceof TranscoderEnvError) {
      console.error(`\n${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }

  const runner = new SpawnRunner();
  for (const bin of [env.FFMPEG_PATH, env.FFPROBE_PATH]) {
    try {
      const r = await runner.run(bin, ['-version'], { timeoutMs: 15_000 });
      if (r.code !== 0) throw new Error(`exit ${r.code}`);
      log.log(`${bin}: ${r.stdout.split('\n')[0]}`);
    } catch (err) {
      console.error(
        `\n${bin} is not usable (${(err as Error).message}). Install ffmpeg or set FFMPEG_PATH / FFPROBE_PATH.\n`,
      );
      process.exit(1);
    }
  }

  const sql = postgres(env.DATABASE_URL, {
    max: 2,
    prepare: false,
    ssl: (env.DB_SSL ?? env.APP_ENV !== 'dev') ? 'require' : false,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  const repo = new DrizzleLibraryRepository({ client: drizzle(sql, { schema }) });
  const storage = new R2LibraryStorage(
    env.R2_ACCOUNT_ID,
    env.R2_ACCESS_KEY_ID,
    env.R2_SECRET_ACCESS_KEY,
    env.LIBRARY_BUCKET,
  );
  const pipelineDeps = {
    storage,
    runner,
    ffmpegPath: env.FFMPEG_PATH,
    ffprobePath: env.FFPROBE_PATH,
    tmpRoot: env.TRANSCODER_TMP_DIR,
    ffmpegTimeoutMs: env.TRANSCODER_FFMPEG_TIMEOUT_MINUTES * 60_000,
    maxSeconds: env.TRANSCODER_MAX_HOURS * 3600,
  };

  const queue = new BullMqJobQueue({
    connection: bullConnection(env.REDIS_URL),
    prefix: `bull:${env.APP_ENV}`,
    queueName: TRANSCODE_QUEUE_NAME,
    concurrency: env.TRANSCODER_CONCURRENCY,
  });
  queue.process(TRANSCODE_JOB, (data, ctx) =>
    handleTranscodeJob(
      {
        repo,
        run: (input) =>
          transcodeVideo({ ...pipelineDeps, log: (m) => log.log(`${input.videoId}: ${m}`) }, input),
        log: (m) => log.log(m),
      },
      data,
      ctx,
    ),
  );
  await queue.start();
  log.log(
    `Transcoder running (APP_ENV=${env.APP_ENV}, concurrency ${env.TRANSCODER_CONCURRENCY}, queue ${TRANSCODE_QUEUE_NAME})`,
  );

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.log(`${signal}: finishing the running job, then exiting`);
    await queue.close();
    await sql.end({ timeout: 5 });
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

await main();

import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import type { JobContext } from '../queue/job-queue.js';
import type { LibraryRepository } from '../modules/library/repositories/library.repository.js';
import type { RenditionRow } from '../modules/library/repositories/records.js';
import { PermanentTranscodeError } from './ffprobe.js';

const dataSchema = z.object({ videoId: z.uuid(), jobId: z.uuid() });

export interface HandlerDeps {
  repo: Pick<LibraryRepository, 'claimTranscode' | 'completeTranscode' | 'failTranscode'>;
  run: (input: {
    videoId: string;
    sourceKey: string;
  }) => Promise<{ durationSeconds: number; renditions: RenditionRow[] }>;
  now?: () => Date;
  log?: (msg: string) => void;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The `library.transcode` job. Claims the job row (a job that was superseded, finished or deleted is acknowledged and
 * skipped), runs the pipeline, then records `ready` + duration + renditions. A transient failure goes back to the queue
 * (BullMQ retries with backoff, 3 attempts); the last attempt, or a permanent problem with the source, marks the video
 * `failed` with a reason an admin can read. Never publishes.
 */
export async function handleTranscodeJob(
  deps: HandlerDeps,
  rawData: unknown,
  ctx: Pick<JobContext, 'isFinalAttempt'>,
): Promise<void> {
  const log = deps.log ?? (() => undefined);
  const now = deps.now ?? (() => new Date());
  const parsed = dataSchema.safeParse(rawData);
  if (!parsed.success) throw new UnrecoverableError('malformed transcode job');
  const { videoId, jobId } = parsed.data;

  const claim = await deps.repo.claimTranscode({ jobId, videoId, now: now() });
  if (!claim.ok) {
    log(`skipping job ${jobId}: ${claim.reason}`);
    return;
  }
  try {
    const result = await deps.run({ videoId, sourceKey: claim.job.sourceKey });
    const stored = await deps.repo.completeTranscode({
      jobId,
      videoId,
      durationSeconds: result.durationSeconds,
      renditions: result.renditions,
      now: now(),
    });
    if (!stored)
      log(`job ${jobId} finished but the video is no longer processing; result discarded`);
  } catch (err) {
    const permanent = err instanceof PermanentTranscodeError;
    await deps.repo.failTranscode({
      jobId,
      videoId,
      reason: messageOf(err),
      final: permanent || ctx.isFinalAttempt,
      now: now(),
    });
    if (permanent) throw new UnrecoverableError(messageOf(err));
    throw err;
  }
}

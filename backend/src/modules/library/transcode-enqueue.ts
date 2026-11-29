import type { JobQueue } from '../../queue/job-queue.js';
import {
  TRANSCODE_ATTEMPTS,
  TRANSCODE_BACKOFF_MS,
  TRANSCODE_JOB,
  type TranscodeJobData,
} from './constants.js';

/** Pushes one transcode request (job id = the row id, so a re-push of a still-queued job is a no-op). */
export function enqueueTranscode(queue: JobQueue, data: TranscodeJobData): Promise<void> {
  return queue.add<TranscodeJobData>(TRANSCODE_JOB, data, {
    jobId: `transcode-${data.jobId}`,
    attempts: TRANSCODE_ATTEMPTS,
    backoff: { type: 'exponential', delayMs: TRANSCODE_BACKOFF_MS },
  });
}

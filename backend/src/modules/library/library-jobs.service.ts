import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { JobQueue } from '../../queue/job-queue.js';
import { publicMarkerKey, REQUEUE_AFTER_MS, STALE_RUNNING_MS } from './constants.js';
import { LIBRARY_CLOCK, type LibraryClock } from './library-viewer.service.js';
import { LIBRARY_REPOSITORY, type LibraryRepository } from './repositories/library.repository.js';
import { LIBRARY_STORAGE, type LibraryStorage } from './storage/library-storage.js';
import { enqueueTranscode } from './transcode-enqueue.js';
import { TRANSCODE_QUEUE } from './transcode-queue.js';

export interface LibraryReconcileResult {
  requeued: number;
  failedStale: number;
  markersFixed: number;
}

/**
 * The hourly library pass (`library.reconcile`): (1) transcode jobs that were queued but never reached the queue are pushed
 * again (same job id, so a message that did arrive is not duplicated); (2) a job `running` for 8 h is a crashed
 * transcoder: the job and its video become `failed` (an admin can retry); (3) the edge `.public` marker is brought in line
 * with the database (present only for a published free video).
 */
@Injectable()
export class LibraryJobsService {
  private readonly logger = new Logger(LibraryJobsService.name);

  constructor(
    @Inject(LIBRARY_REPOSITORY) private readonly repo: LibraryRepository,
    @Inject(LIBRARY_STORAGE) private readonly storage: LibraryStorage,
    @Inject(TRANSCODE_QUEUE) private readonly queue: JobQueue,
    @Optional() @Inject(LIBRARY_CLOCK) private readonly clock: LibraryClock = () => new Date(),
  ) {}

  async reconcile(): Promise<LibraryReconcileResult> {
    const now = this.clock();
    let requeued = 0;
    for (const job of await this.repo.listStaleQueuedJobs(
      new Date(now.getTime() - REQUEUE_AFTER_MS),
      50,
    )) {
      try {
        await enqueueTranscode(this.queue, { videoId: job.videoId, jobId: job.id });
        requeued++;
      } catch (err) {
        this.logger.error({ err }, 'reconcile: could not re-enqueue a transcode job');
      }
    }
    const failedStale = await this.repo.failStaleRunningJobs(
      new Date(now.getTime() - STALE_RUNNING_MS),
      'transcode did not finish in time (transcoder stopped?)',
      now,
    );
    const markersFixed = await this.healMarkers();
    return { requeued, failedStale, markersFixed };
  }

  private async healMarkers(): Promise<number> {
    if (!this.storage.isConfigured()) return 0;
    let fixed = 0;
    for (const t of await this.repo.listMarkerTargets()) {
      try {
        const present = (await this.storage.head(publicMarkerKey(t.id))) !== null;
        if (t.shouldBePublic && !present) {
          await this.storage.put(
            publicMarkerKey(t.id),
            Buffer.alloc(0),
            'application/octet-stream',
            'no-store',
          );
          fixed++;
        } else if (!t.shouldBePublic && present) {
          await this.storage.remove(publicMarkerKey(t.id));
          fixed++;
        }
      } catch (err) {
        this.logger.error({ err }, 'reconcile: marker check failed');
      }
    }
    return fixed;
  }
}

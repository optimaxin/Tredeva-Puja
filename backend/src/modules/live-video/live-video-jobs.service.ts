import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import { callRoom } from '../calls/livekit-token.js';
import { LIVE_VIDEO_REPOSITORY, type LiveVideoRepository } from './live-video.repository.js';
import { LIVEKIT_SERVER_API, type LiveKitServerApi } from './livekit-api.js';
import {
  ACTIVE_STATUSES,
  ROOM_DEPARTURE_TIMEOUT_SECONDS,
  ROOM_EMPTY_TIMEOUT_SECONDS,
  liveClosesAt,
  liveOpensAt,
  recordingKey,
  recordingMayStart,
} from './live-session.js';
import { RECORDING_STORAGE, type RecordingStorage } from './recording-storage.js';

/** The room-open job may run this much early (clock skew, a queue that wakes slightly ahead) before it re-schedules itself. */
const EARLY_TOLERANCE_MS = 60_000;
const RETENTION_BATCH = 200;

export interface RetentionResult {
  checked: number;
  deleted: number;
  errors: number;
}

interface JobContextLike {
  isFinalAttempt: boolean;
}

/**
 * The queue jobs of slice 8a (docs/PHASE8_CONTRACT.md, decisions 2 and 4). All are idempotent: the queue delivers at least once.
 *   live.on-confirmed   fan-out of `booking.confirmed`: schedules the delayed `live.open-room` for an online booking
 *   live.open-room      at `scheduled_for - 15 min`: creates the LiveKit room (a lost job never blocks a session: LiveKit
 *                       auto-creates on first join) and moves the session to `open`
 *   live.start-recording  when both joined and both consented: starts the room-composite egress to the private bucket
 *   live.retention      hourly: deletes recordings past `recording_expires_at`
 */
@Injectable()
export class LiveVideoJobs {
  private readonly logger = new Logger('LiveVideoJobs');
  private readonly clock: Clock;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LIVE_VIDEO_REPOSITORY) private readonly repo: LiveVideoRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(LIVEKIT_SERVER_API) private readonly api: LiveKitServerApi,
    @Inject(RECORDING_STORAGE) private readonly storage: RecordingStorage,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Writes the delayed outbox row (`available_at` = room-open time, never in the past). Idempotent per booking and slot time. */
  private async scheduleOpen(
    bookingId: string,
    opensAt: Date,
    scheduledFor: Date,
    now: Date,
  ): Promise<void> {
    await this.repo.enqueueOutbox([
      {
        topic: OUTBOX_TOPIC.liveOpenRoom,
        payload: { bookingId },
        dedupeKey: `live-open:${bookingId}:${scheduledFor.toISOString()}`,
        availableAt: opensAt.getTime() > now.getTime() ? opensAt : now,
      },
    ]);
  }

  /** `live.on-confirmed`: an online booking was paid, so its room-open job is scheduled. Offline bookings are ignored. */
  async onConfirmed(bookingId: string): Promise<void> {
    const b = await this.bookings.findById(bookingId);
    if (!b || b.mode !== 'online') return;
    await this.scheduleOpen(bookingId, liveOpensAt(b), b.scheduledFor, this.clock());
  }

  /**
   * `live.open-room`. Skips a booking that is gone, offline or no longer active; runs again later when it fires early; does
   * nothing when LiveKit is not configured or the session is already past `scheduled`. A failing LiveKit call throws (the queue
   * retries); on the FINAL attempt the session is marked `failed` (informational: tokens and joins still work, LiveKit creates
   * the room on first join) and the job ends.
   */
  async openRoom(
    bookingId: string,
    ctx: JobContextLike = { isFinalAttempt: false },
  ): Promise<void> {
    const b = await this.bookings.findById(bookingId);
    if (!b || b.mode !== 'online' || !ACTIVE_STATUSES.includes(b.status)) return;
    const now = this.clock();
    const opensAt = liveOpensAt(b);
    if (now.getTime() < opensAt.getTime() - EARLY_TOLERANCE_MS) {
      await this.repo.enqueueOutbox([
        {
          topic: OUTBOX_TOPIC.liveOpenRoom,
          payload: { bookingId },
          dedupeKey: `live-open-again:${bookingId}:${b.scheduledFor.toISOString()}`,
          availableAt: opensAt,
        },
      ]);
      return;
    }
    if (now.getTime() > liveClosesAt(b).getTime()) return;
    if (!this.api.isConfigured()) {
      this.logger.warn(
        `LiveKit is not configured: room of booking ${bookingId} is left to auto-create on first join`,
      );
      return;
    }
    const room = callRoom(bookingId);
    const session = await this.repo.ensureSession(bookingId, room);
    if (session.state !== 'scheduled' && session.state !== 'failed') return;
    try {
      await this.api.createRoom({
        name: room,
        emptyTimeoutSeconds: ROOM_EMPTY_TIMEOUT_SECONDS,
        departureTimeoutSeconds: ROOM_DEPARTURE_TIMEOUT_SECONDS,
        metadata: JSON.stringify({ bookingId }),
      });
    } catch (err) {
      if (!ctx.isFinalAttempt) throw err;
      this.logger.error(
        `opening the room of booking ${bookingId} failed for good: ${(err as Error).message}`,
      );
      Sentry.captureException(err, {
        tags: { job: OUTBOX_TOPIC.liveOpenRoom },
        extra: { bookingId },
      });
      if (await this.repo.transition(bookingId, 'open_failed', now)) {
        await this.repo.appendEvent(bookingId, { kind: 'room_open_failed', data: { via: 'job' } });
      }
      return;
    }
    if (await this.repo.transition(bookingId, 'open', now)) {
      await this.repo.appendEvent(bookingId, { kind: 'room_opened', data: { via: 'job' } });
    }
  }

  /**
   * `live.start-recording`: only when recording is switched on, LiveKit and the private bucket are configured, the session is
   * live and BOTH consented (re-checked here: the booking of record is the database, not the job payload). The `none ->
   * starting` step is one guarded update, so the egress is started once however often the job runs. Failure retries; the final
   * attempt marks the recording `failed` (the session itself carries on).
   */
  async startRecording(
    bookingId: string,
    ctx: JobContextLike = { isFinalAttempt: false },
  ): Promise<void> {
    const s = await this.repo.findSession(bookingId);
    if (!s) return;
    const target = this.storage.egressTarget();
    if (!this.env.LIVE_RECORDING_ENABLED || !this.api.isConfigured() || !target) {
      if (s.recordingState === 'none') {
        await this.repo.appendEvent(bookingId, {
          kind: 'recording_skipped',
          data: { reason: 'not_enabled' },
        });
      }
      return;
    }
    let key: string;
    if (s.recordingState === 'none') {
      if (!recordingMayStart(s)) {
        await this.repo.appendEvent(bookingId, {
          kind: 'recording_skipped',
          data: { reason: 'no_consent_or_not_live' },
        });
        return;
      }
      const started = await this.repo.beginRecording(
        bookingId,
        recordingKey(bookingId, randomUUID()),
      );
      if (!started?.recordingKey) return;
      key = started.recordingKey;
      await this.repo.appendEvent(bookingId, { kind: 'recording_starting' });
    } else if (s.recordingState === 'starting' && !s.egressId && s.recordingKey) {
      key = s.recordingKey; // an earlier run died after the guard: resume with the same object key
    } else {
      return;
    }
    try {
      const { egressId } = await this.api.startRoomRecording({ roomName: s.room, key, target });
      await this.repo.attachEgress(bookingId, egressId);
    } catch (err) {
      if (!ctx.isFinalAttempt) throw err;
      this.logger.error(
        `starting the recording of booking ${bookingId} failed for good: ${(err as Error).message}`,
      );
      Sentry.captureException(err, {
        tags: { job: OUTBOX_TOPIC.liveStartRecording },
        extra: { bookingId },
      });
      if (await this.repo.failRecording(bookingId)) {
        await this.repo.appendEvent(bookingId, {
          kind: 'recording_failed',
          data: { reason: 'egress_start_failed' },
        });
      }
    }
  }

  /**
   * `live.retention` (hourly): a `ready` recording past `recording_expires_at` has its object deleted from the private bucket,
   * then its row marked `deleted` (with an audit row and an event, one transaction). A delete that fails leaves the row `ready`
   * so the next pass tries again; a missing object counts as deleted.
   */
  async retention(): Promise<RetentionResult> {
    const r: RetentionResult = { checked: 0, deleted: 0, errors: 0 };
    if (!this.storage.isConfigured()) return r;
    const now = this.clock();
    for (const s of await this.repo.listExpiredRecordings(now, RETENTION_BATCH)) {
      r.checked++;
      try {
        if (s.recordingKey) await this.storage.delete(s.recordingKey);
        const done = await this.repo.markRecordingDeleted(s.bookingId, {
          actorId: null,
          kind: 'recording_expired',
          reason: 'retention',
          audit: (before, after) => ({
            action: 'live_session.recording.expire',
            targetType: 'live_session',
            targetId: s.bookingId,
            requestId: null,
            ip: null,
            before: {
              recordingState: before.recordingState,
              recordingExpiresAt: before.recordingExpiresAt,
            },
            after: { recordingState: after.recordingState },
          }),
        });
        if (done) r.deleted++;
      } catch (err) {
        r.errors++;
        this.logger.error(`retention of booking ${s.bookingId} failed: ${(err as Error).message}`);
      }
    }
    if (r.errors > 0) {
      Sentry.captureMessage('live recording retention had errors', {
        level: 'error',
        extra: { ...r },
      });
    }
    this.logger.log(
      `live recording retention: checked ${r.checked}, deleted ${r.deleted}, errors ${r.errors}`,
    );
    return r;
  }
}

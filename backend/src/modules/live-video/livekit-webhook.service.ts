import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { webhookPayloadInvalid, webhookSignatureInvalid } from '../bookings/errors.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import { PANDIT_DIRECTORY, type PanditDirectory } from '../realtime/pandit-directory.js';
import { liveNotConfigured } from './errors.js';
import {
  LIVE_VIDEO_REPOSITORY,
  type LiveParty,
  type LiveVideoRepository,
} from './live-video.repository.js';
import {
  parseLiveKitEvent,
  verifyLiveKitWebhook,
  type LiveKitEgress,
  type LiveKitEvent,
} from './livekit-webhook.js';
import {
  bookingIdOfRoom,
  recordingMayStart,
  retentionExpiry,
  DEFAULT_RETENTION_DAYS,
} from './live-session.js';
import { RECORDING_STORAGE, type RecordingStorage } from './recording-storage.js';

export interface LiveKitWebhookReceipt {
  status: 'accepted' | 'ignored';
}

/**
 * `POST /webhooks/livekit` (docs/PHASE8_CONTRACT.md, decision 5): verifies the signature over the RAW body, then applies the
 * event. Every state change is a guarded, monotone update and the event log de-duplicates on LiveKit's event id, so a
 * redelivery, a replay or an out-of-order event can never move a session backwards or start a second recording. Events for
 * rooms that are not `booking-<online booking>` are acknowledged and ignored (offline audio calls share the room naming).
 * Handled: `room_started`, `room_finished`, `participant_joined`, `participant_left`, `egress_started`, `egress_ended`.
 */
@Injectable()
export class LiveKitWebhookService {
  private readonly logger = new Logger('LiveKitWebhook');
  private readonly clock: Clock;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LIVE_VIDEO_REPOSITORY) private readonly repo: LiveVideoRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(PANDIT_DIRECTORY) private readonly directory: PanditDirectory,
    @Inject(RECORDING_STORAGE) private readonly storage: RecordingStorage,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private credentials(): { key: string; secret: string } | null {
    const key = this.env.LIVEKIT_WEBHOOK_KEY ?? this.env.LIVEKIT_API_KEY;
    const secret = this.env.LIVEKIT_WEBHOOK_SECRET ?? this.env.LIVEKIT_API_SECRET;
    return key && secret ? { key, secret } : null;
  }

  async receive(rawBody: unknown, authHeader: string | undefined): Promise<LiveKitWebhookReceipt> {
    const creds = this.credentials();
    if (!creds) throw liveNotConfigured();
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) throw webhookPayloadInvalid();
    // Verified BEFORE parsing or storing anything.
    if (!verifyLiveKitWebhook(rawBody, authHeader, creds.key, creds.secret, this.clock())) {
      throw webhookSignatureInvalid();
    }
    const event = parseLiveKitEvent(rawBody);
    if (!event) throw webhookPayloadInvalid();
    const bookingId = event.roomName ? bookingIdOfRoom(event.roomName) : null;
    if (!bookingId) return { status: 'ignored' };
    const booking = await this.bookings.findById(bookingId);
    if (!booking || booking.mode !== 'online') return { status: 'ignored' };
    // The session exists once anyone asked for a token or consent; a join without one (rooms are auto-created) creates it here.
    await this.repo.ensureSession(bookingId, event.roomName!);
    const handled = await this.apply(event, bookingId, booking.customerId, booking.panditId);
    return { status: handled ? 'accepted' : 'ignored' };
  }

  private async apply(
    e: LiveKitEvent,
    bookingId: string,
    customerId: string,
    panditProfileId: string | null,
  ): Promise<boolean> {
    const now = this.clock();
    switch (e.event) {
      case 'room_started':
        if (await this.repo.transition(bookingId, 'open', now)) {
          await this.repo.appendEvent(bookingId, {
            kind: 'room_opened',
            data: { via: 'webhook' },
            key: `wh:${e.id}`,
          });
        }
        return true;
      case 'participant_joined':
        return this.joined(e, bookingId, customerId, panditProfileId, now);
      case 'participant_left': {
        const party = await this.partyOf(e.participantIdentity, customerId, panditProfileId);
        if (party) {
          await this.repo.appendEvent(bookingId, {
            kind: 'participant_left',
            data: { party },
            key: `wh:${e.id}`,
          });
        }
        return party !== null;
      }
      case 'room_finished':
        if (await this.repo.transition(bookingId, 'room_finished', now)) {
          await this.repo.appendEvent(bookingId, { kind: 'room_finished', key: `wh:${e.id}` });
        }
        return true;
      case 'egress_started':
        return e.egress ? this.egressStarted(e.egress, bookingId, e.id) : false;
      case 'egress_ended':
        return e.egress ? this.egressEnded(e.egress, bookingId, e.id, now) : false;
      default:
        return false;
    }
  }

  /** Only the booking's two participants count (the recorder and anything else that joins the room is ignored). */
  private async partyOf(
    identity: string | null,
    customerId: string,
    panditProfileId: string | null,
  ): Promise<LiveParty | null> {
    if (!identity) return null;
    if (identity === customerId) return 'customer';
    if (panditProfileId && identity === (await this.directory.userIdOf(panditProfileId)))
      return 'pandit';
    return null;
  }

  private async joined(
    e: LiveKitEvent,
    bookingId: string,
    customerId: string,
    panditProfileId: string | null,
    now: Date,
  ): Promise<boolean> {
    const party = await this.partyOf(e.participantIdentity, customerId, panditProfileId);
    if (!party) return false;
    const { session, becameLive } = await this.repo.recordJoin(bookingId, party, now);
    await this.repo.appendEvent(bookingId, {
      kind: 'participant_joined',
      data: { party },
      key: `wh:${e.id}`,
    });
    if (session && becameLive) {
      await this.repo.appendEvent(bookingId, { kind: 'live_started', key: `live-started` });
      if (this.env.LIVE_RECORDING_ENABLED && recordingMayStart(session)) {
        await this.repo.enqueueOutbox([
          {
            topic: OUTBOX_TOPIC.liveStartRecording,
            payload: { bookingId },
            dedupeKey: `live-recording:${bookingId}`,
          },
        ]);
      }
    }
    return true;
  }

  private async egressStarted(
    egress: LiveKitEgress,
    bookingId: string,
    eventId: string,
  ): Promise<boolean> {
    if (await this.repo.markRecordingStarted(bookingId, egress.egressId)) {
      await this.repo.appendEvent(bookingId, {
        kind: 'recording_started',
        data: { egressId: egress.egressId },
        key: `wh:${eventId}`,
      });
    }
    return true;
  }

  /**
   * `egress_ended`: a COMPLETE egress makes the recording `ready` (duration from the first file result, expiry from the
   * retention setting); a failed/aborted/limit one makes it `failed`. An egress that is not the session's own (a stale one) is
   * ignored. If an admin deleted the recording while the egress was still finishing, the object it just wrote is deleted again.
   */
  private async egressEnded(
    egress: LiveKitEgress,
    bookingId: string,
    eventId: string,
    now: Date,
  ): Promise<boolean> {
    if (egress.outcome === 'other') return true;
    const current = await this.repo.findSession(bookingId);
    if (current?.recordingState === 'deleted' && current.recordingKey) {
      try {
        await this.storage.delete(current.recordingKey);
      } catch (err) {
        this.logger.error(
          `could not remove the late object of booking ${bookingId}: ${(err as Error).message}`,
        );
        throw err; // 500: LiveKit redelivers
      }
      return true;
    }
    const ready = egress.outcome === 'complete';
    const days = this.env.LIVE_RECORDING_RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS;
    const done = await this.repo.endRecording(bookingId, egress.egressId, {
      ready,
      durationSeconds: egress.durationSeconds,
      expiresAt: ready ? retentionExpiry(now, days) : null,
    });
    if (done) {
      await this.repo.appendEvent(bookingId, {
        kind: ready ? 'recording_ready' : 'recording_failed',
        data: {
          egressId: egress.egressId,
          ...(egress.filename ? { filename: egress.filename } : {}),
          ...(egress.error ? { error: egress.error.slice(0, 200) } : {}),
        },
        key: `wh:${eventId}`,
      });
    }
    return true;
  }
}

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { AuthUser } from '../auth/auth.types.js';
import { signLiveKitToken, toWsUrl, callRoom } from '../calls/livekit-token.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { BookingAccessService } from '../realtime/booking-access.service.js';
import { RateLimiter } from '../realtime/rate-limiter.js';
import type { LiveSessionRecord } from './live-video.repository.js';
import {
  LIVE_VIDEO_REPOSITORY,
  type LiveParty,
  type LiveVideoRepository,
} from './live-video.repository.js';
import type { ConsentBody, NetworkCheckBody } from './dto/schemas.js';
import {
  bookingNotFound,
  jobNotFound,
  liveAlreadyStarted,
  liveNotConfigured,
  liveNotOnlineBooking,
  liveNotOpen,
  liveRecordingDisabled,
  rateLimited,
  recordingNotAvailable,
  recordingStorageUnavailable,
} from './errors.js';
import { LIVEKIT_SERVER_API, type LiveKitServerApi } from './livekit-api.js';
import {
  CONSENT_STATUSES,
  LIVE_TOKEN_TTL_SECONDS,
  RECORDING_URL_TTL_SECONDS,
  consentOpen,
  liveAllowed,
  liveClosesAt,
  liveOpensAt,
  networkVerdict,
  recommendedMode,
} from './live-session.js';
import {
  RECORDING_STORAGE,
  RecordingStorageError,
  type RecordingStorage,
} from './recording-storage.js';
import type { LiveState, NetworkVerdict } from '../../db/schema/live-video.js';

export interface LiveView {
  state: LiveState;
  opensAt: string;
  closesAt: string;
  canJoin: boolean;
  room: string;
  recording: {
    customerConsent: boolean;
    panditConsent: boolean;
    state: string;
    /** Whether the platform records at all right now (`LIVE_RECORDING_ENABLED` and storage configured). */
    enabled: boolean;
  };
}

export interface LiveToken {
  url: string;
  token: string;
  room: string;
  expiresAt: string;
  audioOnly: boolean;
}

const TOKEN_ATTEMPTS = { max: 10, windowMs: 10 * 60_000 };
const CHECK_ATTEMPTS = { max: 12, windowMs: 60_000 };

export interface NetworkCheckResult {
  verdict: NetworkVerdict;
  recommendedMode: 'video' | 'audio';
}

/**
 * Live video puja for the two participants of an ONLINE booking (docs/PHASE8_CONTRACT.md, decisions 1-4): status, a video token
 * inside the join window, the pre-call network hint, and the dual recording consent. Only the customer and the assigned pandit
 * are ever served; anyone else gets the usual 404.
 */
@Injectable()
export class LiveVideoService {
  private readonly logger = new Logger('LiveVideo');
  private readonly clock: Clock;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LIVE_VIDEO_REPOSITORY) private readonly repo: LiveVideoRepository,
    private readonly access: BookingAccessService,
    private readonly limiter: RateLimiter,
    @Inject(LIVEKIT_SERVER_API) private readonly api: LiveKitServerApi,
    @Inject(RECORDING_STORAGE) private readonly storage: RecordingStorage,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  isConfigured(): boolean {
    return Boolean(this.env.LIVEKIT_URL && this.env.LIVEKIT_API_KEY && this.env.LIVEKIT_API_SECRET);
  }

  /** Recording runs only when switched on AND both LiveKit and the private bucket are configured. */
  recordingEnabled(): boolean {
    return this.env.LIVE_RECORDING_ENABLED && this.isConfigured() && this.storage.isConfigured();
  }

  private async participant(
    user: AuthUser,
    bookingId: string,
    expected?: LiveParty,
  ): Promise<{ booking: BookingRecord; party: LiveParty }> {
    const found = await this.access.resolveParticipant(user, bookingId);
    if (!found || (expected && found.party !== expected)) {
      throw expected === 'pandit' ? jobNotFound() : bookingNotFound();
    }
    if (found.booking.mode !== 'online') throw liveNotOnlineBooking();
    return { booking: found.booking, party: found.party as LiveParty };
  }

  private view(b: BookingRecord, s: LiveSessionRecord | null, now: Date): LiveView {
    return {
      state: s?.state ?? 'scheduled',
      opensAt: liveOpensAt(b).toISOString(),
      closesAt: liveClosesAt(b).toISOString(),
      canJoin: liveAllowed(b, now) && this.isConfigured(),
      room: callRoom(b.id),
      recording: {
        customerConsent: Boolean(s?.recordingConsentAt),
        panditConsent: Boolean(s?.panditRecordingConsentAt),
        state: s?.recordingState ?? 'none',
        enabled: this.recordingEnabled(),
      },
    };
  }

  /** `GET /bookings/:id/live` (either participant). Reads only: it never creates the session row. */
  async status(user: AuthUser, bookingId: string): Promise<LiveView> {
    const { booking } = await this.participant(user, bookingId);
    return this.view(booking, await this.repo.findSession(bookingId), this.clock());
  }

  /**
   * A video token for THIS booking's room: only inside the window (409 LIVE_NOT_OPEN with `details.opensAt`), 30 min,
   * publish microphone + camera (microphone only when `audioOnly`), subscribe, no data publishing, no room admin or record.
   */
  async issueToken(
    user: AuthUser,
    bookingId: string,
    expected: LiveParty,
    audioOnly: boolean,
  ): Promise<LiveToken> {
    const { booking, party } = await this.participant(user, bookingId, expected);
    const now = this.clock();
    if (!liveAllowed(booking, now)) throw liveNotOpen(liveOpensAt(booking), liveClosesAt(booking));
    if (!this.isConfigured()) throw liveNotConfigured();
    if (!(await this.limiter.allow(`live:${bookingId}:${user.id}`, TOKEN_ATTEMPTS)))
      throw rateLimited();
    // LiveKit creates the room on first join; the session row only needs to exist so webhooks and consent have a home.
    await this.repo.ensureSession(bookingId, callRoom(bookingId));
    const expiresAt = new Date(now.getTime() + LIVE_TOKEN_TTL_SECONDS * 1000);
    const token = signLiveKitToken({
      apiKey: this.env.LIVEKIT_API_KEY!,
      apiSecret: this.env.LIVEKIT_API_SECRET!,
      identity: user.id,
      room: callRoom(bookingId),
      ttlSeconds: LIVE_TOKEN_TTL_SECONDS,
      now,
      publishSources: audioOnly ? ['microphone'] : ['microphone', 'camera'],
    });
    await this.repo.appendEvent(bookingId, {
      kind: 'token_issued',
      actorId: user.id,
      data: { party, audioOnly },
    });
    return {
      url: toWsUrl(this.env.LIVEKIT_URL!),
      token,
      room: callRoom(bookingId),
      expiresAt: expiresAt.toISOString(),
      audioOnly,
    };
  }

  /**
   * The client's pre-call probe. The verdict is computed here from fixed thresholds and stored (at most 20 per booking: past that
   * the answer is still given, just not stored); it is a hint for the client and for support, never an access check.
   */
  async networkCheck(
    user: AuthUser,
    bookingId: string,
    input: NetworkCheckBody,
  ): Promise<NetworkCheckResult> {
    await this.participant(user, bookingId);
    if (!(await this.limiter.allow(`live-net:${bookingId}:${user.id}`, CHECK_ATTEMPTS)))
      throw rateLimited();
    const verdict = networkVerdict(input.downKbps, input.upKbps, input.rttMs);
    await this.repo.ensureSession(bookingId, callRoom(bookingId));
    const stored = await this.repo.addNetworkCheck({
      bookingId,
      userId: user.id,
      downKbps: input.downKbps,
      upKbps: input.upKbps,
      rttMs: input.rttMs,
      verdict,
    });
    if (!stored) this.logger.warn(`network check cap reached for booking ${bookingId}; not stored`);
    return { verdict, recommendedMode: recommendedMode(verdict) };
  }

  /**
   * Gives or withdraws THIS party's recording consent. Immutable once granted except by withdrawing, and only until the session
   * is live (409 LIVE_ALREADY_STARTED after). Granting while recording is switched off is refused (409 LIVE_RECORDING_DISABLED);
   * withdrawing is always allowed. Repeating the current answer changes nothing (the first consent time is kept).
   */
  async setConsent(
    user: AuthUser,
    bookingId: string,
    expected: LiveParty,
    body: ConsentBody,
  ): Promise<LiveView> {
    const { booking, party } = await this.participant(user, bookingId, expected);
    const now = this.clock();
    if (!CONSENT_STATUSES.includes(booking.status))
      throw liveNotOpen(liveOpensAt(booking), liveClosesAt(booking));
    if (body.consent && !this.recordingEnabled()) throw liveRecordingDisabled();
    const session = await this.repo.ensureSession(bookingId, callRoom(bookingId));
    if (!consentOpen(session.state)) throw liveAlreadyStarted();
    const has =
      party === 'customer'
        ? session.recordingConsentAt !== null
        : session.panditRecordingConsentAt !== null;
    if (has === body.consent) return this.view(booking, session, now);
    const result = await this.repo.setConsent(bookingId, party, body.consent ? user.id : null, now);
    if (result !== 'ok') throw liveAlreadyStarted();
    await this.repo.appendEvent(bookingId, {
      kind: body.consent ? 'recording_consent_granted' : 'recording_consent_withdrawn',
      actorId: user.id,
      data: { party },
    });
    return this.view(booking, await this.repo.findSession(bookingId), now);
  }

  /** `GET /bookings/:id/live/recording`: a 15-minute signed GET of the PRIVATE object, for the customer only. */
  async recordingLink(
    user: AuthUser,
    bookingId: string,
  ): Promise<{ url: string; expiresAt: string }> {
    await this.participant(user, bookingId, 'customer');
    const now = this.clock();
    const s = await this.repo.findSession(bookingId);
    if (
      !s ||
      s.recordingState !== 'ready' ||
      !s.recordingKey ||
      (s.recordingExpiresAt && s.recordingExpiresAt <= now)
    ) {
      throw recordingNotAvailable();
    }
    if (!this.storage.isConfigured()) throw liveNotConfigured();
    try {
      return {
        url: this.storage.presignGet(s.recordingKey, RECORDING_URL_TTL_SECONDS, now),
        expiresAt: new Date(now.getTime() + RECORDING_URL_TTL_SECONDS * 1000).toISOString(),
      };
    } catch (err) {
      if (err instanceof RecordingStorageError) throw recordingStorageUnavailable();
      throw err;
    }
  }
}

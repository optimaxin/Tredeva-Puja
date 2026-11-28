import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { BookingAccessService } from '../realtime/booking-access.service.js';
import { NOTIFIER, type Notifier } from '../realtime/notifier.js';
import { RateLimiter } from '../realtime/rate-limiter.js';
import { SERVER_EVENT } from '../realtime/realtime.constants.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { CALL_REPOSITORY, type CallRepository } from './call.repository.js';
import { CALL_TOKEN_TTL_SECONDS, callAllowed } from './call-window.js';
import { callRoom, signLiveKitToken, toWsUrl } from './livekit-token.js';

export interface CallToken {
  url: string;
  token: string;
  room: string;
  expiresAt: string;
}

const CALL_ATTEMPTS = { max: 6, windowMs: 10 * 60_000 };

const fail = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

type Party = 'customer' | 'pandit';

/** In-app voice calls over LiveKit (docs/PHASE6_CONTRACT.md, decision 13). The token is hand-signed; no SDK. */
@Injectable()
export class CallsService {
  private readonly logger = new Logger('Calls');
  private readonly clock: Clock;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(CALL_REPOSITORY) private readonly repo: CallRepository,
    private readonly access: BookingAccessService,
    private readonly limiter: RateLimiter,
    private readonly gateway: RealtimeGateway,
    @Inject(NOTIFIER) private readonly notifier: Notifier,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  isConfigured(): boolean {
    return Boolean(this.env.LIVEKIT_URL && this.env.LIVEKIT_API_KEY && this.env.LIVEKIT_API_SECRET);
  }

  async issueToken(user: AuthUser, bookingId: string, expected: Party): Promise<CallToken> {
    const found = await this.access.resolveParticipant(user, bookingId);
    if (!found || found.party !== expected) {
      throw expected === 'pandit'
        ? fail(HttpStatus.NOT_FOUND, 'JOB_NOT_FOUND', 'Job not found')
        : fail(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
    }
    const { booking, party } = found;
    const now = this.clock();
    if (!callAllowed(booking, now)) {
      throw fail(HttpStatus.FORBIDDEN, 'CALL_NOT_ALLOWED', 'A call is not possible for this booking right now');
    }
    if (!this.isConfigured()) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, 'CALLS_NOT_CONFIGURED', 'Calls are not configured');
    }
    if (!(await this.limiter.allow(`call:${bookingId}:${user.id}`, CALL_ATTEMPTS))) {
      throw fail(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Too many call attempts, try again later');
    }
    const expiresAt = new Date(now.getTime() + CALL_TOKEN_TTL_SECONDS * 1000);
    await this.repo.recordIssuance({
      bookingId,
      userId: user.id,
      party: party,
      status: booking.status,
      issuedAt: now,
      expiresAt,
    });
    const room = callRoom(bookingId);
    const token = signLiveKitToken({
      apiKey: this.env.LIVEKIT_API_KEY!,
      apiSecret: this.env.LIVEKIT_API_SECRET!,
      identity: user.id,
      room,
      ttlSeconds: CALL_TOKEN_TTL_SECONDS,
      now,
    });
    const other = party === 'customer' ? found.panditUserId : booking.customerId;
    if (other) await this.ring(other, booking.id, booking.code, party);
    return { url: toWsUrl(this.env.LIVEKIT_URL!), token, room, expiresAt: expiresAt.toISOString() };
  }

  /** `call.incoming` over the socket plus an urgent notification. Best effort: the caller already has its token. */
  private async ring(userId: string, bookingId: string, code: string, from: Party): Promise<void> {
    this.gateway.emitToUser(userId, SERVER_EVENT.callIncoming, { bookingId, from });
    try {
      await this.notifier.callIncoming(userId, { bookingId, code, fromRole: from });
    } catch (err) {
      this.logger.warn(`call_incoming notification failed: ${(err as Error).message}`);
    }
  }
}

import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { z } from 'zod';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.schema.js';
import type { MaskedCallStatus } from '../../../db/schema/masked-calls.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../../bookings/clock.js';
import { BookingAccessService } from '../../realtime/booking-access.service.js';
import { RateLimiter } from '../../realtime/rate-limiter.js';
import { callAllowed } from '../call-window.js';
import {
  MASKED_CALL_PROVIDER,
  MaskedCallProviderError,
  type MaskedCallProvider,
} from './masked-call.provider.js';
import { MASKED_CALL_REPOSITORY, type MaskedCallRepository } from './masked-call.repository.js';
import { CALL_PARTY_PHONES, type CallPartyPhones } from './party-phones.js';

const ATTEMPTS = { max: 3, windowMs: 10 * 60_000 };
/** A call set up less than this long ago and not finished blocks another one for the same booking. */
export const IN_FLIGHT_WINDOW_MS = 5 * 60_000;

const fail = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

export interface MaskedCallResult {
  callId: string;
  status: 'requested';
}

type Party = 'customer' | 'pandit';

/** Exotel's status vocabulary -> ours. Anything unknown is ignored, never guessed at. */
export function mapExotelStatus(raw: string): MaskedCallStatus | null {
  switch (raw.trim().toLowerCase()) {
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'busy':
      return 'busy';
    case 'no-answer':
    case 'no_answer':
      return 'no_answer';
    case 'canceled':
    case 'cancelled':
      return 'canceled';
    case 'in-progress':
    case 'in_progress':
    case 'ringing':
      return 'in_progress';
    default:
      return null;
  }
}

const callbackSchema = z.object({
  CallSid: z.string().min(1).max(128).optional(),
  Status: z.string().min(1).max(32),
  CustomField: z.uuid().optional(),
  Duration: z.coerce.number().int().min(0).max(86_400).optional(),
  ConversationDuration: z.coerce.number().int().min(0).max(86_400).optional(),
});

const sha = (v: string) => createHash('sha256').update(v).digest();

/**
 * Masked PSTN calls through Exotel (phase 12d), an alternative to the LiveKit in-app call. The customer and the assigned
 * pandit never see each other's number: the numbers are decrypted only to build the provider request and are never
 * logged, stored or returned. OFF unless EXOTEL_ENABLED. Every request leaves a `masked_calls` row (the audit trail).
 */
@Injectable()
export class MaskedCallsService {
  private readonly logger = new Logger('MaskedCalls');
  private readonly clock: Clock;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(MASKED_CALL_REPOSITORY) private readonly repo: MaskedCallRepository,
    @Inject(MASKED_CALL_PROVIDER) private readonly provider: MaskedCallProvider,
    @Inject(CALL_PARTY_PHONES) private readonly phones: CallPartyPhones,
    private readonly access: BookingAccessService,
    private readonly limiter: RateLimiter,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  isEnabled(): boolean {
    return this.env.EXOTEL_ENABLED && this.provider.isConfigured();
  }

  async request(user: AuthUser, bookingId: string, expected: Party): Promise<MaskedCallResult> {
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
    if (!this.isEnabled()) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, 'MASKED_CALLS_DISABLED', 'Phone calls are not available');
    }
    if (await this.repo.hasInFlight(bookingId, new Date(now.getTime() - IN_FLIGHT_WINDOW_MS))) {
      throw fail(HttpStatus.CONFLICT, 'CALL_IN_PROGRESS', 'A call for this booking is already being set up');
    }
    if (!(await this.limiter.allow(`masked:${bookingId}:${user.id}`, ATTEMPTS))) {
      throw fail(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Too many call attempts, try again later');
    }
    const otherUserId = party === 'customer' ? found.panditUserId : booking.customerId;
    const [from, to] = otherUserId
      ? await Promise.all([this.phones.phoneOf(user.id), this.phones.phoneOf(otherUserId)])
      : [null, null];
    // Same answer whichever side lacks a number: it must not reveal anything about the other party.
    if (!from || !to) {
      throw fail(HttpStatus.CONFLICT, 'CALL_NUMBER_UNAVAILABLE', 'A phone call is not possible right now');
    }
    const row = await this.repo.create({
      bookingId,
      initiatorUserId: user.id,
      initiatorParty: party,
      provider: this.provider.id,
      now,
    });
    try {
      const { providerCallId } = await this.provider.connect({
        from,
        to,
        customField: row.id,
        statusCallbackUrl: this.statusCallbackUrl(),
      });
      await this.repo.setProviderCallId(row.id, providerCallId, this.clock());
    } catch (err) {
      const reason = err instanceof MaskedCallProviderError ? err.reason : 'unreachable';
      await this.repo.markFailed(row.id, reason, this.clock());
      // Ids and the failure class only: never the numbers, never the provider's response body.
      this.logger.warn(
        `masked call ${row.id} (booking ${bookingId}) provider ${reason}${err instanceof MaskedCallProviderError && err.httpStatus ? ` HTTP ${err.httpStatus}` : ''}`,
      );
      throw fail(HttpStatus.BAD_GATEWAY, 'CALL_PROVIDER_ERROR', 'The call could not be placed, try again shortly');
    }
    this.logger.log(`masked call ${row.id} requested for booking ${bookingId} by ${party}`);
    return { callId: row.id, status: 'requested' };
  }

  private statusCallbackUrl(): string {
    const url = new URL(this.env.EXOTEL_STATUS_CALLBACK_URL!);
    url.searchParams.set('token', this.env.EXOTEL_WEBHOOK_TOKEN!);
    return url.toString();
  }

  /** Constant-time check of the shared secret that Exotel echoes back in the callback URL. */
  verifyToken(given: string | undefined): boolean {
    const expected = this.env.EXOTEL_WEBHOOK_TOKEN;
    if (!expected || !given) return false;
    return timingSafeEqual(sha(given), sha(expected));
  }

  /**
   * Exotel's status callback. Idempotent: a terminal call is never changed, so retries and reordering are harmless.
   * Unknown statuses and unknown calls are acknowledged (and ignored) so Exotel does not retry them forever.
   */
  async onStatus(body: unknown): Promise<{ status: 'ok' }> {
    const parsed = callbackSchema.safeParse(body);
    if (!parsed.success) return { status: 'ok' };
    const b = parsed.data;
    const status = mapExotelStatus(b.Status);
    if (!status || (!b.CallSid && !b.CustomField)) return { status: 'ok' };
    const updated = await this.repo.applyStatus({
      id: b.CustomField ?? null,
      providerCallId: b.CallSid ?? null,
      status,
      durationSeconds: b.ConversationDuration ?? b.Duration ?? null,
      now: this.clock(),
    });
    if (updated) this.logger.log(`masked call ${updated.id} -> ${updated.status}`);
    return { status: 'ok' };
  }
}

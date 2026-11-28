import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { REDIS_CLIENT } from '../../redis/redis.module.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_PANDIT_MAX_PER_HOUR,
  OTP_PANDIT_WINDOW_SECONDS,
} from './constants.js';
import { dispatchNotAvailable, otpInvalid, otpLocked, otpRateLimited } from './errors.js';
import {
  DISPATCH_REPOSITORY,
  type AuditInput,
  type DispatchRepository,
} from './repositories/dispatch.repository.js';

/** The generated code: OTP_LENGTH digits from a CSPRNG, leading zeros kept. */
export const generateOtp = (): string => String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');

/**
 * The door OTP (docs/PHASE6_CONTRACT.md, decision 6). Generated when a booking becomes `pandit_assigned` (by the
 * `booking.pandit_assigned` handler), never earlier. Stored twice: an AES-GCM envelope (the customer reads it back) and
 * an HMAC (verification, constant time). The wrong-attempt counter and the lock live in the table, so they survive
 * restarts; an extra per-pandit limit (Redis, or an in-process counter when Redis is absent) caps tries across bookings.
 */
@Injectable()
export class DoorOtpService {
  private readonly logger = new Logger('DoorOtp');
  private readonly clock: Clock;
  /** Fallback counters when Redis is not configured (dev) or unreachable: per process, not shared. */
  private readonly local = new Map<string, { count: number; resetAt: number }>();

  constructor(
    @Inject(DISPATCH_REPOSITORY) private readonly repo: DispatchRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private seal(bookingId: string, otp: string) {
    return {
      otpEnc: this.crypto.encrypt(PII_FIELDS.bookingDoorOtp, otp),
      otpHash: this.crypto.otpHash(bookingId, otp),
    };
  }

  /** Creates the booking's OTP if it has none (idempotent: a retried handler keeps the first code). */
  async generate(bookingId: string): Promise<boolean> {
    const otp = generateOtp();
    const { created } = await this.repo.insertOtp({ bookingId, ...this.seal(bookingId, otp) }, this.clock());
    return created;
  }

  /** The plaintext code for the customer, or null when none exists. */
  async reveal(bookingId: string): Promise<string | null> {
    const row = await this.repo.findOtp(bookingId);
    return row ? this.crypto.decrypt(PII_FIELDS.bookingDoorOtp, row.otpEnc) : null;
  }

  /** What the pandit's screen shows: locked or not, tries left. Never the code. */
  async state(bookingId: string): Promise<{ locked: boolean; attemptsLeft: number } | null> {
    const row = await this.repo.findOtp(bookingId);
    if (!row) return null;
    const locked = row.lockedUntil !== null && row.lockedUntil > this.clock();
    return { locked, attemptsLeft: locked ? 0 : Math.max(0, OTP_MAX_ATTEMPTS - (row.lockedUntil ? 0 : row.attempts)) };
  }

  /** Drops the OTP (the pandit was un-assigned). */
  remove(bookingId: string): Promise<void> {
    return this.repo.deleteOtp(bookingId);
  }

  /** Regenerates the code and clears attempts and the lock (admin). 409 when the booking has no OTP yet. */
  async reset(bookingId: string, audit?: AuditInput): Promise<void> {
    const otp = generateOtp();
    const row = await this.repo.replaceOtp(bookingId, this.seal(bookingId, otp), this.clock(), audit);
    if (!row) throw dispatchNotAvailable('no_otp');
  }

  /** Resolves when `otp` is right; throws 409 OTP_INVALID, 423 OTP_LOCKED or 429 OTP_RATE_LIMITED. */
  async verify(bookingId: string, panditId: string, otp: string): Promise<void> {
    await this.limitPandit(panditId);
    const hash = this.crypto.otpHash(bookingId, otp);
    let res = await this.repo.attemptOtp(bookingId, hash, this.clock());
    if (res.kind === 'missing') {
      // An assigned booking whose OTP row was never written (the handler has not run): create it, then count this try.
      await this.generate(bookingId);
      res = await this.repo.attemptOtp(bookingId, hash, this.clock());
    }
    if (res.kind === 'ok') return;
    if (res.kind === 'locked') throw otpLocked(res.retryAfterSeconds);
    if (res.kind === 'invalid') throw otpInvalid(res.attemptsLeft);
    throw dispatchNotAvailable('no_otp');
  }

  private async limitPandit(panditId: string): Promise<void> {
    const count = await this.bump(`otp:try:${panditId}`);
    if (count > OTP_PANDIT_MAX_PER_HOUR) throw otpRateLimited(OTP_PANDIT_WINDOW_SECONDS);
  }

  private async bump(key: string): Promise<number> {
    if (this.redis) {
      try {
        const n = await this.redis.incr(key);
        if (n === 1) await this.redis.expire(key, OTP_PANDIT_WINDOW_SECONDS);
        return n;
      } catch (err) {
        this.logger.warn(`redis limiter unavailable, using the in-process counter: ${(err as Error).message}`);
      }
    }
    const now = this.clock().getTime();
    const cur = this.local.get(key);
    if (!cur || cur.resetAt <= now) {
      this.local.set(key, { count: 1, resetAt: now + OTP_PANDIT_WINDOW_SECONDS * 1000 });
      return 1;
    }
    cur.count += 1;
    return cur.count;
  }
}

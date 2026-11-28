import { timingSafeEqual } from 'node:crypto';
import { OTP_LOCK_MINUTES, OTP_MAX_ATTEMPTS } from './constants.js';
import type { OtpAttemptResult, OtpRecord } from './repositories/dispatch.repository.js';

/** Constant-time comparison of two hex digests (different lengths simply do not match). */
export function hashesEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface OtpAttemptPlan {
  result: OtpAttemptResult;
  /** The row after the attempt (what the repository stores). */
  next: Pick<OtpRecord, 'attempts' | 'lockedUntil' | 'verifiedAt'>;
}

/**
 * The one decision both repositories apply under a row lock: a locked row refuses; an expired lock resets the counter;
 * a match clears it; the OTP_MAX_ATTEMPTS-th wrong try locks for OTP_LOCK_MINUTES.
 */
export function planOtpAttempt(row: OtpRecord, expectedHash: string, now: Date): OtpAttemptPlan {
  let attempts = row.attempts;
  let lockedUntil = row.lockedUntil;
  if (lockedUntil && lockedUntil > now) {
    return {
      result: {
        kind: 'locked',
        retryAfterSeconds: Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000),
      },
      next: { attempts, lockedUntil, verifiedAt: row.verifiedAt },
    };
  }
  if (lockedUntil) {
    attempts = 0;
    lockedUntil = null;
  }
  if (hashesEqual(row.otpHash, expectedHash)) {
    return {
      result: { kind: 'ok' },
      next: { attempts: 0, lockedUntil: null, verifiedAt: row.verifiedAt ?? now },
    };
  }
  attempts += 1;
  if (attempts >= OTP_MAX_ATTEMPTS) {
    const until = new Date(now.getTime() + OTP_LOCK_MINUTES * 60_000);
    return {
      result: { kind: 'locked', retryAfterSeconds: OTP_LOCK_MINUTES * 60 },
      next: { attempts, lockedUntil: until, verifiedAt: row.verifiedAt },
    };
  }
  return {
    result: { kind: 'invalid', attemptsLeft: OTP_MAX_ATTEMPTS - attempts },
    next: { attempts, lockedUntil: null, verifiedAt: row.verifiedAt },
  };
}

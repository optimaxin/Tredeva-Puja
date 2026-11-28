import { OTP_LOCK_MINUTES, OTP_MAX_ATTEMPTS } from './constants.js';
import { hashesEqual, planOtpAttempt } from './otp-attempt.js';
import type { OtpRecord } from './repositories/dispatch.repository.js';

const NOW = new Date('2026-12-03T04:00:00Z');
const row = (over: Partial<OtpRecord> = {}): OtpRecord => ({
  bookingId: 'b1',
  otpEnc: 'enc',
  otpHash: 'right',
  attempts: 0,
  lockedUntil: null,
  verifiedAt: null,
  createdAt: NOW,
  regeneratedAt: null,
  ...over,
});

describe('hashesEqual', () => {
  it('compares in constant time and treats different lengths as a mismatch', () => {
    expect(hashesEqual('abc', 'abc')).toBe(true);
    expect(hashesEqual('abc', 'abd')).toBe(false);
    expect(hashesEqual('abc', 'abcd')).toBe(false);
    expect(hashesEqual('', '')).toBe(true);
  });
});

describe('planOtpAttempt', () => {
  it('a match clears the counter and stamps verifiedAt', () => {
    const p = planOtpAttempt(row({ attempts: 3 }), 'right', NOW);
    expect(p.result).toEqual({ kind: 'ok' });
    expect(p.next).toEqual({ attempts: 0, lockedUntil: null, verifiedAt: NOW });
  });

  it('counts wrong tries and reports how many are left', () => {
    let r = row();
    const lefts: number[] = [];
    for (let i = 1; i < OTP_MAX_ATTEMPTS; i++) {
      const p = planOtpAttempt(r, 'wrong', NOW);
      expect(p.result.kind).toBe('invalid');
      lefts.push((p.result as { attemptsLeft: number }).attemptsLeft);
      r = { ...r, ...p.next };
    }
    expect(lefts).toEqual([4, 3, 2, 1]);
  });

  it('the 5th wrong try locks for 15 minutes', () => {
    const p = planOtpAttempt(row({ attempts: 4 }), 'wrong', NOW);
    expect(p.result).toEqual({ kind: 'locked', retryAfterSeconds: OTP_LOCK_MINUTES * 60 });
    expect(p.next.lockedUntil).toEqual(new Date(NOW.getTime() + OTP_LOCK_MINUTES * 60_000));
    expect(p.next.attempts).toBe(5);
  });

  it('a locked row refuses even the right code and reports the time left', () => {
    const lockedUntil = new Date(NOW.getTime() + 10 * 60_000);
    const p = planOtpAttempt(row({ attempts: 5, lockedUntil }), 'right', NOW);
    expect(p.result).toEqual({ kind: 'locked', retryAfterSeconds: 600 });
    expect(p.next.attempts).toBe(5);
  });

  it('once the lock ran out the counter starts again', () => {
    const lockedUntil = new Date(NOW.getTime() - 1000);
    const wrong = planOtpAttempt(row({ attempts: 5, lockedUntil }), 'wrong', NOW);
    expect(wrong.result).toEqual({ kind: 'invalid', attemptsLeft: 4 });
    expect(wrong.next.lockedUntil).toBeNull();
    const right = planOtpAttempt(row({ attempts: 5, lockedUntil }), 'right', NOW);
    expect(right.result.kind).toBe('ok');
  });
});

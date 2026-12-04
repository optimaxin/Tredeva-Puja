import { randomInt } from 'node:crypto';

/** Pure rules of slice 9d (no I/O): tier maths, loyalty points, referral codes. */

export interface TierLike {
  id: string;
  threshold: number;
}

/** Loyalty points for a completed booking: 1 point per `paisePerPoint` of the taxable (pre-GST) amount, rounded down. */
export function pointsForTaxable(taxablePaise: number, paisePerPoint: number): number {
  if (!Number.isInteger(taxablePaise) || taxablePaise <= 0) return 0;
  if (!Number.isInteger(paisePerPoint) || paisePerPoint <= 0) return 0;
  return Math.floor(taxablePaise / paisePerPoint);
}

/** Tiers a lifetime count has reached, ascending. */
export function reachedTiers<T extends TierLike>(count: number, tiers: readonly T[]): T[] {
  return [...tiers].filter((t) => count >= t.threshold).sort((a, b) => a.threshold - b.threshold);
}

export interface TierProgress<T extends TierLike> {
  current: T | null;
  next: T | null;
  /** Completed bookings still needed for `next` (0 when there is none). */
  remaining: number;
  /** 0..100, progress between the current threshold and the next one (100 at the top tier). */
  percent: number;
}

export function tierProgress<T extends TierLike>(
  count: number,
  tiers: readonly T[],
): TierProgress<T> {
  const sorted = [...tiers].sort((a, b) => a.threshold - b.threshold);
  const reached = sorted.filter((t) => count >= t.threshold);
  const current = reached[reached.length - 1] ?? null;
  const next = sorted.find((t) => count < t.threshold) ?? null;
  if (!next) return { current, next: null, remaining: 0, percent: 100 };
  const base = current?.threshold ?? 0;
  const span = next.threshold - base;
  const percent = span > 0 ? Math.min(100, Math.floor(((count - base) / span) * 100)) : 0;
  return { current, next, remaining: next.threshold - count, percent };
}

/** No 0/O/1/I: readable aloud and in print. Mirrors the SQL check `^[A-HJ-NP-Z2-9]{8}$`. */
export const REFERRAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const REFERRAL_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

export function generateReferralCode(): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += REFERRAL_ALPHABET[randomInt(REFERRAL_ALPHABET.length)];
  return out;
}

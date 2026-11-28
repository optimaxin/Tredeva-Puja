import type { BookingStatus } from '../../db/schema/bookings.js';

export const CALL_OPENS_BEFORE_MS = 30 * 60_000;
export const CALL_CLOSES_AFTER_MS = 120 * 60_000;
export const CALL_TOKEN_TTL_SECONDS = 15 * 60;

const CALL_STATUSES: readonly BookingStatus[] = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
];

export interface CallWindowInput {
  status: BookingStatus;
  scheduledFor: Date;
  durationMinutes: number;
}

/**
 * A call may start only while the status is `pandit_assigned | en_route | arrived | in_progress` AND now is inside
 * `[scheduled_for - 30 min, scheduled_for + duration + 120 min]` (docs/PHASE6_CONTRACT.md, decision 13).
 */
export function callAllowed(b: CallWindowInput, now: Date): boolean {
  if (!CALL_STATUSES.includes(b.status)) return false;
  const start = b.scheduledFor.getTime();
  const t = now.getTime();
  return t >= start - CALL_OPENS_BEFORE_MS && t <= start + b.durationMinutes * 60_000 + CALL_CLOSES_AFTER_MS;
}

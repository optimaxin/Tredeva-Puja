import type { BookingStatus } from '../../db/schema/bookings.js';

/** Chat stays open this long after the puja is completed (then read-only). */
export const CHAT_CLOSE_AFTER_MS = 2 * 3_600_000;
/** Message bodies are purged this long after completion. */
export const CHAT_PURGE_AFTER_MS = 24 * 3_600_000;

const OPEN_STATUSES: readonly BookingStatus[] = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
];
const COMPLETED_STATUSES: readonly BookingStatus[] = ['completed', 'reviewed', 'refunded'];

export interface ChatWindowInput {
  status: BookingStatus;
  completedAt: Date | null;
}

export interface ChatWindow {
  open: boolean;
  /** `completed_at + 2 h`, once the booking completed; null before. */
  closesAt: Date | null;
}

/**
 * Chat is open from `pandit_assigned` through 2 h after `completed_at`. A cancelled booking, an un-assigned one
 * (back to `confirmed`) and anything earlier is closed. `chat_closes_at` is derived, never stored.
 */
export function chatWindow(b: ChatWindowInput, now: Date): ChatWindow {
  if (OPEN_STATUSES.includes(b.status)) return { open: true, closesAt: null };
  if (COMPLETED_STATUSES.includes(b.status) && b.completedAt) {
    const closesAt = new Date(b.completedAt.getTime() + CHAT_CLOSE_AFTER_MS);
    return { open: now.getTime() < closesAt.getTime(), closesAt };
  }
  return { open: false, closesAt: null };
}

export interface PurgeInput extends ChatWindowInput {
  cancelledAt: Date | null;
}

/**
 * When the message bodies of a booking must be gone: 24 h after completion (or after cancellation); immediately for a
 * booking that is back to / still before `confirmed` (an un-assigned pandit's conversation must not reach the next
 * one); never while the job is live (null).
 */
export function purgeDueAt(b: PurgeInput, now: Date): Date | null {
  if (OPEN_STATUSES.includes(b.status)) return null;
  const anchor = b.completedAt ?? b.cancelledAt;
  return anchor ? new Date(anchor.getTime() + CHAT_PURGE_AFTER_MS) : now;
}

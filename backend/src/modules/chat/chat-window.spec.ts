import type { BookingStatus } from '../../db/schema/bookings.js';
import { CHAT_CLOSE_AFTER_MS, CHAT_PURGE_AFTER_MS, chatWindow, purgeDueAt } from './chat-window.js';

const DONE = new Date('2026-12-03T07:00:00Z');
const at = (ms: number) => new Date(DONE.getTime() + ms);
const H = 3_600_000;

describe('chatWindow', () => {
  it('is open (no closing time yet) for the four live statuses', () => {
    for (const status of [
      'pandit_assigned',
      'pandit_en_route',
      'pandit_arrived',
      'in_progress',
    ] as BookingStatus[]) {
      expect(chatWindow({ status, completedAt: null }, DONE)).toEqual({
        open: true,
        closesAt: null,
      });
    }
  });

  it('is closed before assignment, after cancellation and for failed bookings', () => {
    for (const status of [
      'created',
      'payment_pending',
      'confirmed',
      'cancelled',
      'failed',
    ] as BookingStatus[]) {
      expect(chatWindow({ status, completedAt: null }, DONE).open).toBe(false);
    }
  });

  it('stays open for exactly 2 h after completion, then is read-only', () => {
    expect(CHAT_CLOSE_AFTER_MS).toBe(2 * H);
    const input = { status: 'completed' as const, completedAt: DONE };
    expect(chatWindow(input, at(1)).open).toBe(true);
    expect(chatWindow(input, at(2 * H - 1)).open).toBe(true);
    expect(chatWindow(input, at(2 * H)).open).toBe(false);
    expect(chatWindow(input, at(2 * H)).closesAt?.toISOString()).toBe(at(2 * H).toISOString());
  });

  it('applies the same 2 h rule to reviewed and refunded bookings', () => {
    for (const status of ['reviewed', 'refunded'] as BookingStatus[]) {
      expect(chatWindow({ status, completedAt: DONE }, at(H)).open).toBe(true);
      expect(chatWindow({ status, completedAt: DONE }, at(3 * H)).open).toBe(false);
    }
  });

  it('a completed status without a completion time is closed', () => {
    expect(chatWindow({ status: 'completed', completedAt: null }, DONE).open).toBe(false);
  });
});

describe('purgeDueAt', () => {
  it('never purges while the job is live', () => {
    expect(
      purgeDueAt({ status: 'in_progress', completedAt: null, cancelledAt: null }, DONE),
    ).toBeNull();
  });

  it('is exactly 24 h after completion or after cancellation', () => {
    expect(CHAT_PURGE_AFTER_MS).toBe(24 * H);
    expect(purgeDueAt({ status: 'completed', completedAt: DONE, cancelledAt: null }, DONE)).toEqual(
      at(24 * H),
    );
    expect(purgeDueAt({ status: 'cancelled', completedAt: null, cancelledAt: DONE }, DONE)).toEqual(
      at(24 * H),
    );
  });

  it('is due immediately for an un-assigned booking (back to confirmed)', () => {
    expect(purgeDueAt({ status: 'confirmed', completedAt: null, cancelledAt: null }, DONE)).toEqual(
      DONE,
    );
  });
});

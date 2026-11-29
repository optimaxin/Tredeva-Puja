import type { BookingStatus } from '../../db/schema/bookings.js';
import { LIVE_STATES } from '../../db/schema/live-video.js';
import {
  AUDIO_MIN_KBPS,
  GOOD_MAX_RTT_MS,
  GOOD_MIN_KBPS,
  LIVE_CLOSES_AFTER_MS,
  LIVE_OPENS_BEFORE_MS,
  LIVE_STATUSES,
  LIVE_TOKEN_TTL_SECONDS,
  bookingIdOfRoom,
  consentOpen,
  liveAllowed,
  liveClosesAt,
  liveOpensAt,
  networkVerdict,
  nextLiveState,
  recommendedMode,
  recordingKey,
  recordingMayStart,
  retentionExpiry,
  statesAllowing,
  type LiveTrigger,
} from './live-session.js';

const MIN = 60_000;
const START = new Date('2026-12-03T04:30:00.000Z');
const DURATION = 60;
const input = (status: BookingStatus = 'pandit_assigned') => ({
  status,
  scheduledFor: START,
  durationMinutes: DURATION,
});
const T = START.getTime();

describe('liveAllowed (the join window)', () => {
  it('opens 15 min before the slot and closes 60 min after it ends, both ends inclusive', () => {
    expect(LIVE_OPENS_BEFORE_MS).toBe(15 * MIN);
    expect(LIVE_CLOSES_AFTER_MS).toBe(60 * MIN);
    expect(LIVE_TOKEN_TTL_SECONDS).toBe(30 * 60);
    expect(liveAllowed(input(), new Date(T - 15 * MIN - 1))).toBe(false);
    expect(liveAllowed(input(), new Date(T - 15 * MIN))).toBe(true);
    expect(liveAllowed(input(), new Date(T + (DURATION + 60) * MIN))).toBe(true);
    expect(liveAllowed(input(), new Date(T + (DURATION + 60) * MIN + 1))).toBe(false);
    expect(liveOpensAt(input()).getTime()).toBe(T - 15 * MIN);
    expect(liveClosesAt(input()).getTime()).toBe(T + (DURATION + 60) * MIN);
  });

  it('allows exactly the four live statuses', () => {
    const now = new Date(T);
    expect([...LIVE_STATUSES]).toEqual([
      'pandit_assigned',
      'pandit_en_route',
      'pandit_arrived',
      'in_progress',
    ]);
    for (const s of LIVE_STATUSES) expect(liveAllowed(input(s), now)).toBe(true);
    for (const s of [
      'created',
      'payment_pending',
      'confirmed',
      'completed',
      'reviewed',
      'cancelled',
      'refunded',
      'failed',
    ] as BookingStatus[]) {
      expect(liveAllowed(input(s), now)).toBe(false);
    }
  });

  it('the window is the booking duration, not a fixed length', () => {
    const long = { ...input(), durationMinutes: 180 };
    expect(liveAllowed(long, new Date(T + 200 * MIN))).toBe(true);
    expect(liveAllowed(input(), new Date(T + 200 * MIN))).toBe(false);
  });
});

describe('the live state machine', () => {
  const triggers: LiveTrigger[] = ['open', 'both_joined', 'room_finished', 'open_failed'];

  it('has the documented transitions and nothing else', () => {
    const table: Record<string, Partial<Record<LiveTrigger, string>>> = {
      scheduled: {
        open: 'open',
        both_joined: 'live',
        room_finished: 'ended',
        open_failed: 'failed',
      },
      open: { both_joined: 'live', room_finished: 'ended', open_failed: 'failed' },
      live: { room_finished: 'ended' },
      failed: { open: 'open', both_joined: 'live', room_finished: 'ended' },
      ended: {},
    };
    for (const s of LIVE_STATES) {
      for (const t of triggers) expect(nextLiveState(s, t)).toBe(table[s]![t] ?? null);
    }
  });

  it('`ended` is terminal and `live` never goes back', () => {
    for (const t of triggers) expect(nextLiveState('ended', t)).toBeNull();
    expect(nextLiveState('live', 'open')).toBeNull();
    expect(nextLiveState('live', 'open_failed')).toBeNull();
    expect(nextLiveState('live', 'both_joined')).toBeNull();
  });

  it('statesAllowing lists the guard states of a trigger', () => {
    expect(statesAllowing('open').sort()).toEqual(['failed', 'scheduled']);
    expect(statesAllowing('room_finished').sort()).toEqual(['failed', 'live', 'open', 'scheduled']);
    expect(statesAllowing('open_failed').sort()).toEqual(['open', 'scheduled']);
  });

  it('consent can change only before the session is live', () => {
    expect(LIVE_STATES.filter(consentOpen)).toEqual(['scheduled', 'open', 'failed']);
  });
});

describe('networkVerdict (fixed thresholds)', () => {
  it('good needs >= 1500 kbps both ways and rtt <= 300 ms, boundaries inclusive', () => {
    expect([GOOD_MIN_KBPS, GOOD_MAX_RTT_MS, AUDIO_MIN_KBPS]).toEqual([1500, 300, 150]);
    expect(networkVerdict(1500, 1500, 300)).toBe('good');
    expect(networkVerdict(1499, 1500, 300)).toBe('audio_only');
    expect(networkVerdict(1500, 1499, 300)).toBe('audio_only');
    expect(networkVerdict(1500, 1500, 301)).toBe('audio_only');
  });

  it('audio_only needs >= 150 kbps both ways (rtt is not part of it); below that is poor', () => {
    expect(networkVerdict(150, 150, 5000)).toBe('audio_only');
    expect(networkVerdict(149, 150, 10)).toBe('poor');
    expect(networkVerdict(150, 149, 10)).toBe('poor');
    expect(networkVerdict(0, 0, 0)).toBe('poor');
  });

  it('recommends video only for good', () => {
    expect(recommendedMode('good')).toBe('video');
    expect(recommendedMode('audio_only')).toBe('audio');
    expect(recommendedMode('poor')).toBe('audio');
  });
});

describe('recording rules', () => {
  const base = {
    state: 'live' as const,
    recordingConsentAt: new Date(),
    panditRecordingConsentAt: new Date(),
  };
  it('starts only when BOTH consented and the session is live', () => {
    expect(recordingMayStart(base)).toBe(true);
    expect(recordingMayStart({ ...base, recordingConsentAt: null })).toBe(false);
    expect(recordingMayStart({ ...base, panditRecordingConsentAt: null })).toBe(false);
    for (const state of ['scheduled', 'open', 'ended', 'failed'] as const) {
      expect(recordingMayStart({ ...base, state })).toBe(false);
    }
  });

  it('keys and expiry', () => {
    expect(recordingKey('b1', 'r1')).toBe('recordings/b1/r1.mp4');
    expect(retentionExpiry(new Date('2026-01-01T00:00:00Z'), 90).toISOString()).toBe(
      '2026-04-01T00:00:00.000Z',
    );
  });

  it('maps only booking-<uuid> rooms back to the booking id', () => {
    const id = '0b5f4a84-5d0c-4a52-8d63-1f3a2f3c9e11';
    expect(bookingIdOfRoom(`booking-${id}`)).toBe(id);
    expect(bookingIdOfRoom(`booking-${id}x`)).toBeNull();
    expect(bookingIdOfRoom(`room-${id}`)).toBeNull();
    expect(bookingIdOfRoom('booking-nope')).toBeNull();
  });
});

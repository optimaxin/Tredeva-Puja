import type { BookingStatus } from '../../db/schema/bookings.js';
import type { LiveState, NetworkVerdict } from '../../db/schema/live-video.js';

/** Join window (docs/PHASE8_CONTRACT.md, decision 2): 15 min before the slot until 60 min after it ends. */
export const LIVE_OPENS_BEFORE_MS = 15 * 60_000;
export const LIVE_CLOSES_AFTER_MS = 60 * 60_000;
export const LIVE_TOKEN_TTL_SECONDS = 30 * 60;
/** The room stays open this long with nobody in it, and this long after the last participant leaves. */
export const ROOM_EMPTY_TIMEOUT_SECONDS = 30 * 60;
export const ROOM_DEPARTURE_TIMEOUT_SECONDS = 120;
/** A signed recording link lives 15 minutes (decision 4). */
export const RECORDING_URL_TTL_SECONDS = 15 * 60;
export const MAX_NETWORK_CHECKS = 20;
export const DEFAULT_RETENTION_DAYS = 90;

export const LIVE_STATUSES: readonly BookingStatus[] = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
];
/** Statuses of a booking that is still going to happen (paid, not yet over): rooms are opened and consent may be given. */
export const ACTIVE_STATUSES: readonly BookingStatus[] = ['confirmed', ...LIVE_STATUSES];
/** Statuses in which a consent may still be given or withdrawn (before the session starts). */
export const CONSENT_STATUSES: readonly BookingStatus[] = ACTIVE_STATUSES;

export interface LiveWindowInput {
  status: BookingStatus;
  scheduledFor: Date;
  durationMinutes: number;
}

export const liveOpensAt = (b: Pick<LiveWindowInput, 'scheduledFor'>): Date =>
  new Date(b.scheduledFor.getTime() - LIVE_OPENS_BEFORE_MS);
export const liveClosesAt = (b: Pick<LiveWindowInput, 'scheduledFor' | 'durationMinutes'>): Date =>
  new Date(b.scheduledFor.getTime() + b.durationMinutes * 60_000 + LIVE_CLOSES_AFTER_MS);

/**
 * A video token may be issued only while the status is `pandit_assigned | en_route | arrived | in_progress` AND now is inside
 * `[scheduled_for - 15 min, scheduled_for + duration + 60 min]`, both ends inclusive.
 */
export function liveAllowed(b: LiveWindowInput, now: Date): boolean {
  if (!LIVE_STATUSES.includes(b.status)) return false;
  const t = now.getTime();
  return t >= liveOpensAt(b).getTime() && t <= liveClosesAt(b).getTime();
}

// ----------------------------------------------------------------------------- state machine
export type LiveTrigger = 'open' | 'both_joined' | 'room_finished' | 'open_failed';

const TRANSITIONS: Readonly<Record<LiveState, Partial<Record<LiveTrigger, LiveState>>>> = {
  scheduled: { open: 'open', both_joined: 'live', room_finished: 'ended', open_failed: 'failed' },
  // LiveKit creates a room on first join, so a participant may arrive without any "open" step.
  open: { both_joined: 'live', room_finished: 'ended', open_failed: 'failed' },
  live: { room_finished: 'ended' },
  // A failed open never blocks a session: the first join (or a later open) moves it on.
  failed: { open: 'open', both_joined: 'live', room_finished: 'ended' },
  ended: {},
};

/** The state after `trigger`, or null when the trigger is not valid from `from` (callers treat that as "already past it"). */
export const nextLiveState = (from: LiveState, trigger: LiveTrigger): LiveState | null =>
  TRANSITIONS[from][trigger] ?? null;

/** The states from which `trigger` is valid (used to write guarded `UPDATE ... WHERE state IN (...)`). */
export const statesAllowing = (trigger: LiveTrigger): LiveState[] =>
  (Object.keys(TRANSITIONS) as LiveState[]).filter((s) => TRANSITIONS[s][trigger] !== undefined);

/** Consent may change only before the session has started. */
export const consentOpen = (state: LiveState): boolean =>
  state === 'scheduled' || state === 'open' || state === 'failed';

// ----------------------------------------------------------------------------- network verdict
export const GOOD_MIN_KBPS = 1500;
export const GOOD_MAX_RTT_MS = 300;
export const AUDIO_MIN_KBPS = 150;

/**
 * Fixed thresholds (decision 3 / contract): `good` needs >= 1500 kbps BOTH ways and rtt <= 300 ms; `audio_only` needs
 * >= 150 kbps both ways; anything else is `poor`. Only a hint: the server never trusts it for access.
 */
export function networkVerdict(downKbps: number, upKbps: number, rttMs: number): NetworkVerdict {
  if (downKbps >= GOOD_MIN_KBPS && upKbps >= GOOD_MIN_KBPS && rttMs <= GOOD_MAX_RTT_MS)
    return 'good';
  if (downKbps >= AUDIO_MIN_KBPS && upKbps >= AUDIO_MIN_KBPS) return 'audio_only';
  return 'poor';
}

export const recommendedMode = (v: NetworkVerdict): 'video' | 'audio' =>
  v === 'good' ? 'video' : 'audio';

// ----------------------------------------------------------------------------- recording
/** Recording starts only when BOTH consented AND the session is live (decision 4). */
export function recordingMayStart(s: {
  state: LiveState;
  recordingConsentAt: Date | null;
  panditRecordingConsentAt: Date | null;
}): boolean {
  return s.state === 'live' && s.recordingConsentAt !== null && s.panditRecordingConsentAt !== null;
}

/** Private R2 object key of a recording: `recordings/<bookingId>/<recordingId>.mp4` (see the deviation note in LiveKitServerApi). */
export const recordingKey = (bookingId: string, recordingId: string): string =>
  `recordings/${bookingId}/${recordingId}.mp4`;

export const retentionExpiry = (from: Date, days: number): Date =>
  new Date(from.getTime() + days * 86_400_000);

const ROOM_RE = /^booking-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** The booking id inside a `booking-<id>` room name, or null for any other room. */
export const bookingIdOfRoom = (room: string): string | null => ROOM_RE.exec(room)?.[1] ?? null;

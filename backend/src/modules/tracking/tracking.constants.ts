/** docs/PHASE6_CONTRACT.md, decision 10. */
export const MIN_PING_INTERVAL_MS = 2_000;
export const MAX_ACCURACY_M = 500;
export const MAX_TS_SKEW_MS = 60_000;
export const LOCATION_TTL_MS = 120_000;
/** Aggregates (for the completion summary) live a day: the puja itself can take hours. */
export const AGG_TTL_MS = 24 * 3_600_000;
export const GEOFENCE_RADIUS_M = 100;
/** Consecutive pings inside the geofence before the system marks the pandit arrived. */
export const GEOFENCE_PINGS = 2;
export const STALE_AFTER_MS = 90_000;
export const STALE_SWEEP_EVERY_MS = 30_000;
export const STALE_NOTICE_TTL_MS = 5 * 60_000;
export const ETA_FAILURE_BACKOFF_MS = 30_000;
/** `distance x 1.35 / 22 km/h`, floor 1 minute. */
export const ROAD_FACTOR = 1.35;
export const AVG_SPEED_KMH = 22;

export const TRACK_GEO_KEY = 'track:geo';
export const TRACK_ACTIVE_KEY = 'track:active';
export const trackKey = (bookingId: string) => `track:${bookingId}`;
export const aggKey = (bookingId: string) => `track:agg:${bookingId}`;
export const etaKey = (bookingId: string) => `track:eta:${bookingId}`;
export const etaFailKey = (bookingId: string) => `track:etafail:${bookingId}`;
export const etaLastKey = (bookingId: string) => `track:etalast:${bookingId}`;
export const fenceKey = (bookingId: string) => `track:fence:${bookingId}`;
export const staleKey = (bookingId: string) => `track:stale:${bookingId}`;
/** Offline batch uploads (Phase 11 pandit app): at most this many points per request, none older than the max age. */
export const BATCH_MAX_POINTS = 60;
export const BATCH_MAX_AGE_MS = 30 * 60_000;
/** Newest accepted point time per booking: makes batch replays idempotent and drops points older than a live ping. */
export const lastTsKey = (bookingId: string) => `track:lastts:${bookingId}`;
export const pingGateKey = (bookingId: string) => `track:rl:${bookingId}`;

export const STALE_SWEEP_JOB = 'tracking.stale-sweep';

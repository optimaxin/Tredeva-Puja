/** Server -> client events (docs/PHASE6_CONTRACT.md). The client never sends anything else. */
export const SERVER_EVENT = {
  bookingStatus: 'booking.status',
  trackingLocation: 'tracking.location',
  trackingEta: 'tracking.eta',
  trackingStale: 'tracking.stale',
  chatMessage: 'chat.message',
  chatClosed: 'chat.closed',
  callIncoming: 'call.incoming',
} as const;

/** Client -> server events. */
export const CLIENT_EVENT = {
  bookingJoin: 'booking.join',
  bookingLeave: 'booking.leave',
  trackingPing: 'tracking.ping',
  chatSend: 'chat.send',
} as const;

/** More inbound events than this in `FLOOD_WINDOW_MS` from one socket (valid or not) disconnects it. */
export const FLOOD_MAX_EVENTS = 200;
export const FLOOD_WINDOW_MS = 10_000;
/** Handshakes per client address per minute (unauthenticated floods). */
export const HANDSHAKE_LIMIT = { max: 60, windowMs: 60_000 };
/** How long a socket's cached user (roles) is trusted before it is re-read from the database. */
export const USER_REFRESH_MS = 60_000;
export const DEFAULT_DEV_SOCKET_ORIGINS = ['http://localhost:3000'];

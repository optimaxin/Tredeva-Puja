/**
 * The location backlog, as pure functions over a serialisable state. The background task appends pings here
 * (persisted in AsyncStorage by PersistentPingQueue) and the flusher drains it in batches once there is a network.
 */

export interface QueuedPing {
  bookingId: string;
  lat: number;
  lng: number;
  /** Metres. Omitted when the device did not report one. */
  accuracy?: number;
  /** Device clock, epoch ms (the API's `ts`). */
  ts: number;
}

export interface QueueState {
  items: QueuedPing[];
  /** Pings discarded for age, overflow or permanent rejection (diagnostics only). */
  dropped: number;
}

export const emptyQueue: QueueState = { items: [], dropped: 0 };

export const QUEUE_LIMITS = {
  /** ~4 h of pings at one every 10 s. Beyond this the oldest go first. */
  maxItems: 1500,
  /** Pings older than this are no longer worth sending. */
  maxAgeMs: 6 * 3_600_000,
  /** Per request. The API's own batch cap is not published yet; stay small. */
  batchSize: 50,
  /** A ping this far ahead of the device clock is a clock glitch. */
  maxFutureMs: 5 * 60_000,
  /** The API rejects accuracy above this. */
  maxAccuracyM: 500,
} as const;

export const pingKey = (p: Pick<QueuedPing, "bookingId" | "ts">): string => `${p.bookingId}:${p.ts}`;

export function isValidPing(p: QueuedPing, now: number): boolean {
  return (
    /^[0-9a-f-]{36}$/i.test(p.bookingId) &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    Number.isInteger(p.ts) &&
    p.ts > 0 &&
    p.ts <= now + QUEUE_LIMITS.maxFutureMs &&
    (p.accuracy === undefined || (Number.isFinite(p.accuracy) && p.accuracy >= 0))
  );
}

/** Adds pings: invalid ones are ignored, duplicates (same booking + ts) collapse, order is by ts, overflow drops the oldest. */
export function enqueue(state: QueueState, incoming: QueuedPing[], now: number): QueueState {
  const seen = new Set(state.items.map(pingKey));
  const added: QueuedPing[] = [];
  let dropped = state.dropped;
  for (const raw of incoming) {
    const p: QueuedPing = { ...raw };
    // The API refuses accuracy over the cap; such a ping is useless anyway, but keep the position and say nothing about accuracy.
    if (p.accuracy !== undefined && p.accuracy > QUEUE_LIMITS.maxAccuracyM) delete p.accuracy;
    if (!isValidPing(p, now) || seen.has(pingKey(p))) continue;
    seen.add(pingKey(p));
    added.push(p);
  }
  if (added.length === 0) return state;
  let items = [...state.items, ...added].sort((a, b) => a.ts - b.ts);
  if (items.length > QUEUE_LIMITS.maxItems) {
    dropped += items.length - QUEUE_LIMITS.maxItems;
    items = items.slice(items.length - QUEUE_LIMITS.maxItems);
  }
  return { items, dropped };
}

export function pruneExpired(state: QueueState, now: number): QueueState {
  const items = state.items.filter((p) => now - p.ts <= QUEUE_LIMITS.maxAgeMs);
  return items.length === state.items.length
    ? state
    : { items, dropped: state.dropped + (state.items.length - items.length) };
}

export interface Batch {
  bookingId: string;
  /** Oldest first within the batch. */
  pings: QueuedPing[];
}

/**
 * The next request to send. Newest first: after an outage the customer should see where the pandit is now, then the
 * trail is back-filled. One booking per batch (the endpoint is per booking), the booking with the freshest ping first.
 */
export function nextBatch(state: QueueState, size: number = QUEUE_LIMITS.batchSize): Batch | null {
  const last = state.items[state.items.length - 1];
  if (!last) return null;
  const pings = state.items.filter((p) => p.bookingId === last.bookingId).slice(-size);
  return { bookingId: last.bookingId, pings };
}

/** Removes the pings of a batch that the server took (or permanently refused). */
export function acknowledge(state: QueueState, batch: Batch, asDropped = false): QueueState {
  const gone = new Set(batch.pings.map(pingKey));
  const items = state.items.filter((p) => !gone.has(pingKey(p)));
  return { items, dropped: state.dropped + (asDropped ? state.items.length - items.length : 0) };
}

/** Drops everything for a booking (the job ended and the server no longer accepts its pings). */
export function clearBooking(state: QueueState, bookingId: string): QueueState {
  const items = state.items.filter((p) => p.bookingId !== bookingId);
  return { items, dropped: state.dropped + (state.items.length - items.length) };
}

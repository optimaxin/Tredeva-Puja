import { initialBackoff, type BackoffState } from "../backoff";
import { JsonDoc, type KeyValueStore } from "../kv";
import type { FlushDeps } from "./flush";
import { emptyQueue, enqueue, pingKey, clearBooking, type QueuedPing, type QueueState } from "./ping-queue";
import type { Fix } from "./policy";

export interface PingDoc {
  queue: QueueState;
  backoff: BackoffState;
}

export const emptyPingDoc: PingDoc = { queue: emptyQueue, backoff: initialBackoff };

const isPingDoc = (v: unknown): v is PingDoc => {
  const d = v as PingDoc;
  return !!d && Array.isArray(d.queue?.items) && typeof d.queue.dropped === "number" && typeof d.backoff?.attempts === "number";
};

/** The job whose location is being shared right now (survives app restarts and the background task's cold start). */
export interface ActiveTracking {
  bookingId: string;
  status: string;
  /** The last fix kept, so thinning continues across wake-ups. */
  lastFix: Fix | null;
}

const isActive = (v: unknown): v is ActiveTracking | null =>
  v === null || (typeof v === "object" && typeof (v as ActiveTracking).bookingId === "string");

export function createTrackingStore(kv: KeyValueStore) {
  const pings = new JsonDoc<PingDoc>(kv, "pandit.pingQueue.v1", emptyPingDoc, isPingDoc);
  const active = new JsonDoc<ActiveTracking | null>(kv, "pandit.activeTracking.v1", null, isActive);

  return {
    readActive: () => active.read(),
    setActive: (a: ActiveTracking | null) => active.write(a),
    updateActive: (fn: (a: ActiveTracking | null) => ActiveTracking | null) =>
      active.update((cur) => ({ next: fn(cur), result: undefined })),
    readPings: () => pings.read(),
    count: async () => (await pings.read()).queue.items.length,
    append: (items: QueuedPing[], now: number) =>
      pings.update((cur) => ({ next: { ...cur, queue: enqueue(cur.queue, items, now) }, result: undefined })),
    clearBooking: (bookingId: string) =>
      pings.update((cur) => ({ next: { ...cur, queue: clearBooking(cur.queue, bookingId) }, result: undefined })),
    /**
     * Load/save pair for flushQueue. save() applies only what the flush removed to the *current* queue, so pings
     * appended by the background task while a request was in flight are never overwritten.
     */
    flushIO(): Pick<FlushDeps, "load" | "save"> {
      let loaded: QueuedPing[] = [];
      return {
        load: async () => {
          const d = await pings.read();
          loaded = d.queue.items;
          return d;
        },
        save: async (s) => {
          const keep = new Set(s.queue.items.map(pingKey));
          const removed = new Set(loaded.filter((p) => !keep.has(pingKey(p))).map(pingKey));
          await pings.update((cur) => ({
            next: {
              queue: { items: cur.queue.items.filter((p) => !removed.has(pingKey(p))), dropped: s.queue.dropped },
              backoff: s.backoff,
            },
            result: undefined,
          }));
          loaded = s.queue.items;
        },
      };
    },
  };
}

export type TrackingStore = ReturnType<typeof createTrackingStore>;

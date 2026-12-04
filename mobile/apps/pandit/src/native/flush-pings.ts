import { flushQueue, type FlushResult } from "../lib/tracking/flush";
import { backgroundApi, trackingStore } from "./runtime";

let inFlight: Promise<FlushResult> | null = null;

/** Uploads the queued pings. Concurrent callers share one run so a batch is never sent twice at once. */
export function flushPings(): Promise<FlushResult> {
  inFlight ??= flushQueue({
    ...trackingStore.flushIO(),
    post: (b) =>
      backgroundApi().uploadLocations(
        b.bookingId,
        b.pings.map(({ lat, lng, accuracy, ts }) => ({ lat, lng, ...(accuracy !== undefined ? { accuracy } : {}), ts })),
      ),
    now: Date.now,
  }).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

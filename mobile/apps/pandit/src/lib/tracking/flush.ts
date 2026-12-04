import { canAttempt, initialBackoff, onFailure, onSuccess, type BackoffOptions, type BackoffState } from "../backoff";
import { acknowledge, nextBatch, pruneExpired, type Batch, type QueueState } from "./ping-queue";

/** What to do with a failed upload. */
export type FailureKind =
  /** Network down, timeout, rate limit, server error: keep the pings, back off. */
  | "retry"
  /** Signed out, password change pending, or no longer a pandit: keep the pings, stop until the app is opened. */
  | "pause"
  /** The server will never take these (job over, not mine, bad data): drop the batch. */
  | "drop";

/** Classifies an ApiError-like value by status (0 = network failure). */
export function classifyFailure(e: unknown): FailureKind {
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : 0;
  if (status === 0 || status === 408 || status === 425 || status === 429 || status >= 500) return "retry";
  if (status === 401 || status === 403) return "pause";
  return "drop";
}

export interface FlushDeps {
  load: () => Promise<{ queue: QueueState; backoff: BackoffState }>;
  save: (s: { queue: QueueState; backoff: BackoffState }) => Promise<void>;
  /** Sends one batch; throws an ApiError-like on failure. */
  post: (batch: Batch) => Promise<void>;
  now: () => number;
  backoff?: BackoffOptions;
  /** Safety valve per flush so a huge backlog cannot hold a background task open. */
  maxBatches?: number;
}

export interface FlushResult {
  sent: number;
  dropped: number;
  remaining: number;
  status: "empty" | "idle" | "waiting" | "retry" | "paused" | "stopped-early";
}

/**
 * Drains the queue batch by batch, saving after every step so a crash never re-sends more than one batch (and the
 * server is idempotent per ts). Honours the persisted backoff so repeated background wake-ups do not hammer a down API.
 */
export async function flushQueue(deps: FlushDeps): Promise<FlushResult> {
  const max = deps.maxBatches ?? 20;
  let { queue, backoff } = await deps.load();
  queue = pruneExpired(queue, deps.now());
  if (queue.items.length === 0) {
    await deps.save({ queue, backoff: initialBackoff });
    return { sent: 0, dropped: 0, remaining: 0, status: "empty" };
  }
  if (!canAttempt(backoff, deps.now())) {
    return { sent: 0, dropped: 0, remaining: queue.items.length, status: "waiting" };
  }
  let sent = 0;
  let dropped = 0;
  for (let i = 0; i < max; i++) {
    const batch = nextBatch(queue);
    if (!batch) {
      await deps.save({ queue, backoff: onSuccess() });
      return { sent, dropped, remaining: 0, status: "idle" };
    }
    try {
      await deps.post(batch);
      queue = acknowledge(queue, batch);
      backoff = onSuccess();
      sent += batch.pings.length;
    } catch (e) {
      const kind = classifyFailure(e);
      if (kind === "drop") {
        queue = acknowledge(queue, batch, true);
        dropped += batch.pings.length;
        continue;
      }
      if (kind === "retry") backoff = onFailure(backoff, deps.now(), deps.backoff);
      await deps.save({ queue, backoff });
      return { sent, dropped, remaining: queue.items.length, status: kind === "retry" ? "retry" : "paused" };
    }
    await deps.save({ queue, backoff });
  }
  await deps.save({ queue, backoff });
  return { sent, dropped, remaining: queue.items.length, status: queue.items.length ? "stopped-early" : "idle" };
}

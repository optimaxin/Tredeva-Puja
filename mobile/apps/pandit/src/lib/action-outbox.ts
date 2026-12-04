import { canAttempt, initialBackoff, onFailure, onSuccess, type BackoffOptions, type BackoffState } from "./backoff";
import { classifyFailure } from "./tracking/flush";
import type { JobAction } from "./job-flow";

/**
 * Job steps that may be taken with a bad connection: "I am on my way", "I have arrived", "puja done". They are
 * replayed in order once the network is back. Not queued on purpose: accepting an offer (it expires and is taken by
 * someone else) and starting with the door OTP (the customer must be reachable and the server counts attempts).
 */
export type QueueableAction = Exclude<JobAction, "start">;

export interface OutboxItem {
  /** `${bookingId}:${action}`: at most one pending per step, so a double tap is one request. */
  key: string;
  bookingId: string;
  action: QueueableAction;
  queuedAt: number;
}

export interface OutboxState {
  items: OutboxItem[];
  backoff: BackoffState;
}

export const emptyOutbox: OutboxState = { items: [], backoff: initialBackoff };

export const isQueueable = (a: JobAction): a is QueueableAction => a !== "start";

export function enqueueAction(state: OutboxState, bookingId: string, action: QueueableAction, now: number): OutboxState {
  const key = `${bookingId}:${action}`;
  if (state.items.some((i) => i.key === key)) return state;
  return { ...state, items: [...state.items, { key, bookingId, action, queuedAt: now }] };
}

/** True while a step for this booking is waiting to be sent (the screen shows "will send when online"). */
export const hasPending = (state: OutboxState, bookingId: string): boolean => state.items.some((i) => i.bookingId === bookingId);

export interface OutboxDeps {
  load: () => Promise<OutboxState>;
  save: (s: OutboxState) => Promise<void>;
  post: (item: OutboxItem) => Promise<void>;
  now: () => number;
  backoff?: BackoffOptions;
  /** Called for each item the server refused for good (e.g. 409: the step was already done or is no longer allowed). */
  onDropped?: (item: OutboxItem, e: unknown) => void;
}

export interface OutboxResult {
  sent: number;
  dropped: number;
  remaining: number;
  status: "empty" | "idle" | "waiting" | "retry" | "paused";
}

/** Sends in order; stops at the first transient failure so a later step never overtakes an earlier one. */
export async function flushOutbox(deps: OutboxDeps): Promise<OutboxResult> {
  let state = await deps.load();
  if (state.items.length === 0) return { sent: 0, dropped: 0, remaining: 0, status: "empty" };
  if (!canAttempt(state.backoff, deps.now())) return { sent: 0, dropped: 0, remaining: state.items.length, status: "waiting" };
  let sent = 0;
  let dropped = 0;
  while (state.items.length > 0) {
    const item = state.items[0]!;
    try {
      await deps.post(item);
      sent++;
      state = { items: state.items.slice(1), backoff: onSuccess() };
    } catch (e) {
      const kind = classifyFailure(e);
      if (kind === "drop") {
        dropped++;
        deps.onDropped?.(item, e);
        state = { ...state, items: state.items.slice(1) };
      } else {
        state = kind === "retry" ? { ...state, backoff: onFailure(state.backoff, deps.now(), deps.backoff) } : state;
        await deps.save(state);
        return { sent, dropped, remaining: state.items.length, status: kind === "retry" ? "retry" : "paused" };
      }
    }
    await deps.save(state);
  }
  return { sent, dropped, remaining: 0, status: "idle" };
}

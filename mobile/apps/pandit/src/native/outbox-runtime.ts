import AsyncStorage from "@react-native-async-storage/async-storage";
import { emptyOutbox, flushOutbox, enqueueAction, type OutboxResult, type OutboxState, type QueueableAction } from "../lib/action-outbox";
import { initialBackoff } from "../lib/backoff";
import { JsonDoc } from "../lib/kv";
import { backgroundApi } from "./runtime";

const isOutbox = (v: unknown): v is OutboxState =>
  !!v && Array.isArray((v as OutboxState).items) && typeof (v as OutboxState).backoff?.attempts === "number";

const doc = new JsonDoc<OutboxState>(AsyncStorage, "pandit.actionOutbox.v1", { items: [], backoff: initialBackoff }, isOutbox);
void emptyOutbox;

export const readOutbox = () => doc.read();

export function queueAction(bookingId: string, action: QueueableAction): Promise<void> {
  return doc.update((cur) => ({ next: enqueueAction(cur, bookingId, action, Date.now()), result: undefined }));
}

let inFlight: Promise<OutboxResult> | null = null;

/** Sends queued job steps in order. Shared by every caller (foreground, reconnect, app resume). */
export function flushActions(onDropped?: (bookingId: string, action: string) => void): Promise<OutboxResult> {
  let loaded: string[] = [];
  inFlight ??= flushOutbox({
    load: async () => {
      const d = await doc.read();
      loaded = d.items.map((i) => i.key);
      return d;
    },
    // Apply only what this flush removed to the *current* outbox, so a step queued mid-request is never overwritten.
    save: async (s) => {
      const keep = new Set(s.items.map((i) => i.key));
      const removed = new Set(loaded.filter((k) => !keep.has(k)));
      await doc.update((cur) => ({ next: { items: cur.items.filter((i) => !removed.has(i.key)), backoff: s.backoff }, result: undefined }));
      loaded = s.items.map((i) => i.key);
    },
    post: async (item) => void (await backgroundApi().act(item.bookingId, item.action)),
    now: Date.now,
    onDropped: (i) => onDropped?.(i.bookingId, i.action),
  }).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

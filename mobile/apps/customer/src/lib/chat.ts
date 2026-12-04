import type { ChatMessage } from "./types";

export const CHAT_POLL_MS = 8000;
export const CHAT_BODY_MAX = 1000;

/**
 * Adds messages by id (a socket event, the send ack and the HTTP list can carry the same one), keeps the sender's
 * `notice` when a later copy lacks it, and returns oldest first.
 */
export function mergeMessages(existing: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const m of incoming) {
    const prev = byId.get(m.id);
    byId.set(m.id, prev?.notice && !m.notice ? { ...m, notice: prev.notice } : m);
  }
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export const canSend = (body: string): boolean => body.trim().length > 0 && body.length <= CHAT_BODY_MAX;

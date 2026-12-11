import type { ChatMessage } from "../../api";

/** Poll the first page this often while the socket is not live (and the chat is open). Same as the web (use-chat.ts). */
export const CHAT_POLL_MS = 8000;
export const CHAT_BODY_MAX = 1000;
export const CHAT_PAGE = 50;

/**
 * Adds messages by id (a socket event, the ack and the HTTP list can all carry the same one), keeps the sender's
 * `notice` when a later copy lacks it, and returns oldest first. Port of mergeMessages in the web use-chat.ts.
 */
export function mergeMessages(existing: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const m of incoming) {
    const prev = byId.get(m.id);
    byId.set(m.id, prev?.notice && !m.notice ? { ...m, notice: prev.notice } : m);
  }
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Characters left for the composer, never negative. */
export const charsLeft = (body: string): number => Math.max(0, CHAT_BODY_MAX - body.length);

/** A message can be sent when it has text after trimming and is within the limit. */
export const canSend = (body: string): boolean => body.trim().length > 0 && body.length <= CHAT_BODY_MAX;

/** The sender (only) sees a gentle contact-sharing notice under a flagged message. */
export const showsContactNotice = (m: ChatMessage): boolean => m.mine && (m.flagged || m.notice !== undefined);

/** A socket send failed because the socket was not usable (not because the server said no): fall back to HTTP. */
export const isTransportFailureCode = (code: string | undefined): boolean => code === "NOT_CONNECTED" || code === "TIMEOUT";

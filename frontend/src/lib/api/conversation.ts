/**
 * Booking chat and voice-call API (Phase 6, docs/PHASE6_CONTRACT.md "Customer additions"). The
 * customer and the pandit use the same shapes under different prefixes:
 *   customer  /bookings/:id/chat/messages, /bookings/:id/call/token
 *   pandit    /pandit/jobs/:bookingId/chat/messages, /pandit/jobs/:bookingId/call/token
 * HTTP is the fallback; the live path is the socket (lib/realtime).
 */
import { createSender, enc, query, type ApiOptions } from "./send";

/** Shown to the sender of a flagged message (backend `chat/dto/schemas.ts`, `notice`). */
export interface ChatNotice {
  code: "CONTACT_SHARING_NOT_ALLOWED";
  message: string;
}

export interface ChatMessage {
  id: string;
  bookingId: string;
  senderRole: "customer" | "pandit";
  /** Masked for the recipient when `masked`; null once purged (24 h after completion). */
  body: string | null;
  flagged: boolean;
  masked: boolean;
  createdAt: string;
  mine: boolean;
  purged: boolean;
  /** Only on the sender's copy of a flagged message. */
  notice?: ChatNotice;
}

export interface ChatPage {
  items: ChatMessage[];
  nextCursor: string | null;
  open: boolean;
  closesAt: string | null;
}

export const CHAT_BODY_MAX = 1000;

export interface CallToken {
  /** LiveKit server URL (wss://...). */
  url: string;
  token: string;
  room: string;
  expiresAt: string;
}

export type ConversationRole = "customer" | "pandit";

export const conversationBase = (role: ConversationRole, bookingId: string): string =>
  role === "pandit" ? `/pandit/jobs/${enc(bookingId)}` : `/bookings/${enc(bookingId)}`;

export function createConversationApi(role: ConversationRole, options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    messages: (
      bookingId: string,
      params: { cursor?: string | null; limit?: number } = {},
    ) =>
      send<ChatPage>(
        "GET",
        `${conversationBase(role, bookingId)}/chat/messages${query({
          cursor: params.cursor,
          limit: params.limit,
        })}`,
      ),
    /** HTTP fallback of `chat.send`; `clientId` makes a retry return the stored message. */
    send: (bookingId: string, body: string, clientId?: string) =>
      send<ChatMessage>("POST", `${conversationBase(role, bookingId)}/chat/messages`, {
        json: clientId ? { body, clientId } : { body },
      }),
    callToken: (bookingId: string) =>
      send<CallToken>("POST", `${conversationBase(role, bookingId)}/call/token`, {
        json: {},
      }),
  };
}

export type ConversationApi = ReturnType<typeof createConversationApi>;

export const customerConversationApi: ConversationApi = createConversationApi("customer");
export const panditConversationApi: ConversationApi = createConversationApi("pandit");

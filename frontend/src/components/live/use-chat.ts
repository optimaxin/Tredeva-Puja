"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  useBookingRoom,
  useRealtimeClient,
  useRealtimeEvent,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";
import { newRequestId } from "@/lib/api/client";
import type { ChatMessage, ConversationApi } from "@/lib/api/conversation";
import { isIdentityApiError } from "@/lib/api/identity";
import { isTransportFailure, toApiError } from "@/lib/realtime/errors";

/** Poll the first page this often while the socket is not live (and the chat is open). */
export const CHAT_POLL_MS = 8000;
const PAGE = 50;

/**
 * Adds messages by id (a socket event, the ack and the HTTP list can all carry the same one), keeps
 * the sender's `notice` when a later copy lacks it, and returns oldest first.
 */
export function mergeMessages(
  existing: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
): ChatMessage[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const m of incoming) {
    const prev = byId.get(m.id);
    byId.set(m.id, prev?.notice && !m.notice ? { ...m, notice: prev.notice } : m);
  }
  return [...byId.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export interface ChatState {
  messages: ChatMessage[];
  /** False once the server says the conversation is closed (read-only). */
  open: boolean;
  closesAt: string | null;
  loading: boolean;
  loadError: unknown;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => Promise<void>;
  sending: boolean;
  sendError: unknown;
  /** Resolves true when the message was stored. */
  send: (body: string) => Promise<boolean>;
}

/**
 * One booking's chat: history over HTTP, live messages over the socket (HTTP polling every 8 s while
 * the socket is down), sending over the socket with an HTTP fallback (same `clientId`, so a retry
 * never duplicates). `chatOpen` is the booking's own flag; a `chat.closed` event or a CHAT_CLOSED
 * answer closes it for good.
 */
export function useChat(
  bookingId: string,
  api: Pick<ConversationApi, "messages" | "send">,
  chatOpen: boolean,
): ChatState {
  const client = useRealtimeClient();
  const status = useRealtimeStatus();
  const live = status === "connected";
  useBookingRoom(bookingId);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [serverOpen, setServerOpen] = useState(true);
  const [closesAt, setClosesAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>(null);
  const loadedOnce = useRef(false);

  const readFirstPage = useCallback(async () => {
    const page = await api.messages(bookingId, { limit: PAGE });
    setMessages((m) => mergeMessages(m, page.items));
    setServerOpen(page.open);
    setClosesAt(page.closesAt);
    if (!loadedOnce.current) setCursor(page.nextCursor);
    loadedOnce.current = true;
    return page;
  }, [api, bookingId]);

  useEffect(() => {
    let cancelled = false;
    loadedOnce.current = false;
    const id = setTimeout(() => {
      readFirstPage().then(
        () => !cancelled && (setLoading(false), setLoadError(null)),
        (e: unknown) => !cancelled && (setLoading(false), setLoadError(e)),
      );
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [readFirstPage]);

  // Polling fallback, plus one catch-up read when the socket comes back after a gap.
  const open = chatOpen && serverOpen;
  const wasLive = useRef(live);
  useEffect(() => {
    if (!open || loading) return;
    if (live) {
      if (!wasLive.current) void readFirstPage().catch(() => undefined);
      wasLive.current = true;
      return;
    }
    wasLive.current = false;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible")
        void readFirstPage().catch(() => undefined);
    }, CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [live, open, loading, readFirstPage]);

  useRealtimeEvent("chat.message", (m) => {
    if (m.bookingId === bookingId) setMessages((all) => mergeMessages(all, [m]));
  });
  useRealtimeEvent("chat.closed", (e) => {
    if (e.bookingId === bookingId) setServerOpen(false);
  });

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api.messages(bookingId, { cursor, limit: PAGE });
      setMessages((m) => mergeMessages(m, page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setLoadError(e);
    } finally {
      setLoadingMore(false);
    }
  }, [api, bookingId, cursor]);

  const send = useCallback(
    async (body: string): Promise<boolean> => {
      const text = body.trim();
      if (!text) return false;
      const clientId = newRequestId();
      setSending(true);
      setSendError(null);
      try {
        let stored: ChatMessage;
        try {
          stored =
            client && live
              ? await client.sendChat(bookingId, text, clientId)
              : await api.send(bookingId, text, clientId);
        } catch (e) {
          if (!isTransportFailure(e)) throw e;
          stored = await api.send(bookingId, text, clientId);
        }
        setMessages((m) => mergeMessages(m, [stored]));
        return true;
      } catch (e) {
        const err = toApiError(e);
        if (isIdentityApiError(err) && err.code === "CHAT_CLOSED") setServerOpen(false);
        setSendError(err);
        return false;
      } finally {
        setSending(false);
      }
    },
    [api, bookingId, client, live],
  );

  return {
    messages,
    open,
    closesAt,
    loading,
    loadError,
    hasMore: cursor !== null,
    loadingMore,
    loadMore,
    sending,
    sendError,
    send,
  };
}

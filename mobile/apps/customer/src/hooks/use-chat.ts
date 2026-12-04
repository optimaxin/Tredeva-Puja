import { useCallback, useEffect, useRef, useState } from "react";
import { useCustomerRealtime, useLive, useRealtimeEvent, useBookingRoom } from "./use-realtime";
import { useApi } from "./use-customer";
import { fallbackUuid, isApiError } from "@tredeva/shared";
import { CHAT_POLL_MS, mergeMessages } from "../lib/chat";
import type { ChatMessage } from "../lib/types";

/**
 * One booking's chat: history over HTTP, live messages over the socket (HTTP polling while it is down), sending over the
 * socket with an HTTP fallback under the same clientId so a retry never duplicates. `chat.closed` makes it read-only.
 */
export function useChat(bookingId: string, chatOpen: boolean) {
  const api = useApi();
  const client = useCustomerRealtime();
  const live = useLive();
  useBookingRoom(bookingId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [open, setOpen] = useState(chatOpen);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const refresh = useCallback(async () => {
    try {
      const page = await api.chat.messages(bookingId, { limit: 50 });
      if (!alive.current) return;
      setMessages((cur) => mergeMessages(cur, page.items));
      setOpen(page.open);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [api, bookingId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (live || !open) return;
    const id = setInterval(() => void refresh(), CHAT_POLL_MS);
    return () => clearInterval(id);
  }, [live, open, refresh]);

  useRealtimeEvent("chat.message", (m) => m.bookingId === bookingId && setMessages((cur) => mergeMessages(cur, [m])));
  useRealtimeEvent("chat.closed", (e) => e.bookingId === bookingId && setOpen(false));

  const send = useCallback(
    async (body: string): Promise<boolean> => {
      const text = body.trim();
      if (!text) return false;
      setSending(true);
      setSendError(null);
      const clientId = fallbackUuid();
      try {
        let stored: ChatMessage;
        try {
          stored = await client.sendChat<ChatMessage>(bookingId, text, clientId);
        } catch (e) {
          // Socket not ready or timed out: the HTTP path with the same clientId returns the stored message if it did land.
          if (isApiError(e)) throw e;
          stored = await api.chat.send(bookingId, text, clientId);
        }
        if (alive.current) setMessages((cur) => mergeMessages(cur, [stored]));
        return true;
      } catch (e) {
        if (alive.current) {
          setSendError(e);
          if ((e as { code?: string }).code === "CHAT_CLOSED") setOpen(false);
        }
        return false;
      } finally {
        if (alive.current) setSending(false);
      }
    },
    [api, client, bookingId],
  );

  return { messages, open, loading, error, sending, sendError, send, live, reload: refresh };
}

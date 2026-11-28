"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  useRealtimeEvent,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";
import {
  notificationsApi as defaultApi,
  type AppNotification,
  type NotificationsApi,
} from "@/lib/api/notifications";
import { announceNotificationsChanged, NOTIFICATIONS_CHANGED } from "@/lib/notifications";

/** Without a socket the unread count is re-read this often. */
export const NOTIFICATIONS_POLL_MS = 60_000;
const PAGE = 20;

type Api = Pick<NotificationsApi, "list" | "markRead" | "markAllRead">;

/** Unread count for the header bell: one tiny read, then live events, else a 60 s poll. */
export function useUnreadCount(api: Pick<NotificationsApi, "list"> = defaultApi): number {
  const [unread, setUnread] = useState(0);
  const live = useRealtimeStatus() === "connected";

  const read = useCallback(() => {
    api.list({ limit: 1 }).then(
      (page) => setUnread(page.unread),
      () => undefined,
    );
  }, [api]);

  useEffect(() => {
    read();
    window.addEventListener(NOTIFICATIONS_CHANGED, read);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, read);
  }, [read]);
  useEffect(() => {
    if (live) {
      read(); // a reconnect may have missed events
      return;
    }
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") read();
    }, NOTIFICATIONS_POLL_MS);
    return () => clearInterval(timer);
  }, [live, read]);
  useRealtimeEvent("notification.new", () => setUnread((n) => n + 1));
  return unread;
}

export interface NotificationList {
  items: AppNotification[];
  unread: number;
  loading: boolean;
  error: unknown;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => Promise<void>;
  reload: () => void;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  /** A failed mark-read keeps the list as it was and reports here. */
  actionError: unknown;
}

/** The notifications list: newest first, live prepends, optimistic read/read-all. */
export function useNotificationList(api: Api = defaultApi): NotificationList {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [version, setVersion] = useState(0);
  const live = useRealtimeStatus() === "connected";
  const first = useRef(true);

  useEffect(() => {
    let cancelled = false;
    api.list({ limit: PAGE }).then(
      (page) => {
        if (cancelled) return;
        setItems(page.items);
        setUnread(page.unread);
        setCursor(page.nextCursor);
        setError(null);
        setLoading(false);
      },
      (e: unknown) => {
        if (cancelled) return;
        setError(e);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  // Re-read quietly when the socket (re)connects after the first load.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = live ? setTimeout(() => setVersion((v) => v + 1), 0) : undefined;
    return () => clearTimeout(id);
  }, [live]);

  useRealtimeEvent("notification.new", (n) => {
    setItems((all) => (all.some((x) => x.id === n.id) ? all : [n, ...all]));
    setUnread((c) => c + 1);
  });

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api.list({ cursor, limit: PAGE });
      setItems((all) => [
        ...all,
        ...page.items.filter((n) => !all.some((x) => x.id === n.id)),
      ]);
      setCursor(page.nextCursor);
      setUnread(page.unread);
    } catch (e) {
      setError(e);
    } finally {
      setLoadingMore(false);
    }
  }, [api, cursor]);

  const markRead = useCallback(
    async (id: string) => {
      const target = items.find((n) => n.id === id);
      if (!target || target.readAt) return;
      setActionError(null);
      const now = new Date().toISOString();
      setItems((all) => all.map((n) => (n.id === id ? { ...n, readAt: now } : n)));
      setUnread((c) => Math.max(0, c - 1));
      try {
        await api.markRead(id);
        announceNotificationsChanged();
      } catch (e) {
        setItems((all) => all.map((n) => (n.id === id ? { ...n, readAt: null } : n)));
        setUnread((c) => c + 1);
        setActionError(e);
      }
    },
    [api, items],
  );

  const markAllRead = useCallback(async () => {
    setActionError(null);
    const before = items;
    const beforeUnread = unread;
    const now = new Date().toISOString();
    setItems((all) => all.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    setUnread(0);
    try {
      await api.markAllRead();
      announceNotificationsChanged();
    } catch (e) {
      setItems(before);
      setUnread(beforeUnread);
      setActionError(e);
    }
  }, [api, items, unread]);

  const reload = useCallback(() => {
    setLoading(true);
    setVersion((v) => v + 1);
  }, []);

  return {
    items,
    unread,
    loading,
    error,
    hasMore: cursor !== null,
    loadingMore,
    loadMore,
    reload,
    markRead,
    markAllRead,
    actionError,
  };
}

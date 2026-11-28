"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ResourceState } from "@/components/account/use-resource";
import {
  bookingsApi as defaultApi,
  type BookingDetail,
  type BookingsApi,
} from "@/lib/api/bookings";
import { BOOKING_POLL_MS, isTerminalStatus } from "@/lib/bookings/status";
import {
  useBookingRoom,
  useRealtimeEvent,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";

/** While the socket is live the poll only backs it up (events trigger the real refreshes). */
export const BOOKING_POLL_LIVE_MS = 60_000;

export interface BookingPoll {
  state: ResourceState<BookingDetail>;
  reload: () => void;
  /** Replaces the booking with a fresher copy (e.g. the result of a cancel). */
  apply: (booking: BookingDetail) => void;
  /** Silent re-read (used after a chat or call event; failures only set `stale`). */
  refresh: () => void;
  /** The last background refresh failed (the shown data may be stale). */
  stale: boolean;
}

/**
 * Loads a booking and keeps it fresh: every 10 s while its status can still change and the tab
 * is visible, and straight away when the tab becomes visible again. Polling stops at a terminal
 * status. A failed background refresh keeps the last good data and sets `stale`.
 *
 * Phase 6: when the realtime socket is connected the hook joins the booking room, refreshes on every
 * `booking.status` event, and slows the poll to a 60 s safety net; otherwise it polls as before.
 * Without a provider (or signed out) nothing changes: this is the polling fallback.
 */
export function useBookingPoll(
  id: string,
  api: Pick<BookingsApi, "get"> = defaultApi,
  intervalMs: number = BOOKING_POLL_MS,
): BookingPoll {
  const [state, setState] = useState<ResourceState<BookingDetail>>({ status: "loading" });
  const [stale, setStale] = useState(false);
  const current = useRef<BookingDetail | null>(null);
  const live = useRealtimeStatus() === "connected";
  const pollMs = live ? Math.max(intervalMs, BOOKING_POLL_LIVE_MS) : intervalMs;
  useBookingRoom(id);

  const apply = useCallback((booking: BookingDetail) => {
    current.current = booking;
    setState({ status: "ready", data: booking });
    setStale(false);
  }, []);

  const fetchOnce = useCallback(
    async (background: boolean) => {
      try {
        apply(await api.get(id));
      } catch (error) {
        if (background && current.current) setStale(true);
        else setState({ status: "error", error });
      }
    },
    [api, id, apply],
  );

  useEffect(() => {
    let cancelled = false;
    api.get(id).then(
      (booking) => !cancelled && apply(booking),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, id, apply]);

  useRealtimeEvent("booking.status", (event) => {
    if (event.bookingId === id) void fetchOnce(true);
  });

  // A socket that (re)connects may have missed events: read the booking once more.
  useEffect(() => {
    if (live && current.current) void fetchOnce(true);
  }, [live, fetchOnce]);

  useEffect(() => {
    const active = () =>
      document.visibilityState === "visible" &&
      current.current !== null &&
      !isTerminalStatus(current.current.status);
    const timer = setInterval(() => {
      if (active()) void fetchOnce(true);
    }, pollMs);
    const onVisible = () => {
      if (active()) void fetchOnce(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchOnce, pollMs]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    void fetchOnce(false);
  }, [fetchOnce]);

  const refresh = useCallback(() => void fetchOnce(true), [fetchOnce]);

  return { state, reload, apply, stale, refresh };
}

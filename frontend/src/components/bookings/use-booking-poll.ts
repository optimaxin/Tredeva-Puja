"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ResourceState } from "@/components/account/use-resource";
import {
  bookingsApi as defaultApi,
  type BookingDetail,
  type BookingsApi,
} from "@/lib/api/bookings";
import { BOOKING_POLL_MS, isTerminalStatus } from "@/lib/bookings/status";

export interface BookingPoll {
  state: ResourceState<BookingDetail>;
  reload: () => void;
  /** Replaces the booking with a fresher copy (e.g. the result of a cancel). */
  apply: (booking: BookingDetail) => void;
  /** The last background refresh failed (the shown data may be stale). */
  stale: boolean;
}

/**
 * Loads a booking and keeps it fresh: every 10 s while its status can still change and the tab
 * is visible, and straight away when the tab becomes visible again. Polling stops at a terminal
 * status. A failed background refresh keeps the last good data and sets `stale`.
 *
 * TODO(Phase 6): replace this polling with a Socket.IO subscription to the booking room (the
 * same events feed the pandit app and the live tracking map). This is the only place that polls.
 */
export function useBookingPoll(
  id: string,
  api: Pick<BookingsApi, "get"> = defaultApi,
  intervalMs: number = BOOKING_POLL_MS,
): BookingPoll {
  const [state, setState] = useState<ResourceState<BookingDetail>>({ status: "loading" });
  const [stale, setStale] = useState(false);
  const current = useRef<BookingDetail | null>(null);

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

  useEffect(() => {
    const live = () =>
      document.visibilityState === "visible" &&
      current.current !== null &&
      !isTerminalStatus(current.current.status);
    const timer = setInterval(() => {
      if (live()) void fetchOnce(true);
    }, intervalMs);
    const onVisible = () => {
      if (live()) void fetchOnce(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchOnce, intervalMs]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    void fetchOnce(false);
  }, [fetchOnce]);

  return { state, reload, apply, stale };
}

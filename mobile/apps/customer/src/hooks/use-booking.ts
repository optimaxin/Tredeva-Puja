import { useEffect, useRef } from "react";
import { useApi, useQuery } from "./use-customer";
import { useBookingRoom, useLive, useRealtimeEvent } from "./use-realtime";
import { BOOKING_POLL_MS, isTerminalStatus } from "../lib/status";

/**
 * One booking: fetched once, refreshed by `booking.status` over the socket, and polled every 10 s while the socket is
 * down (and the booking can still change) so the screen never silently goes stale.
 */
export function useBooking(id: string) {
  const api = useApi();
  const q = useQuery(() => api.bookings.get(id), [api, id]);
  const live = useLive();
  useBookingRoom(id);
  useRealtimeEvent("booking.status", (e) => {
    if (e.bookingId === id) q.reload();
  });
  const reload = useRef(q.reload);
  reload.current = q.reload;
  const terminal = q.data ? isTerminalStatus(q.data.status) : false;
  useEffect(() => {
    if (live || terminal) return;
    const timer = setInterval(() => reload.current(), BOOKING_POLL_MS);
    return () => clearInterval(timer);
  }, [live, terminal]);
  return q;
}

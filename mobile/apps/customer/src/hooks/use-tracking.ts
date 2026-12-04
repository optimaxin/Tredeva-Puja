import { useEffect, useReducer, useRef, useState } from "react";
import { useApi } from "./use-customer";
import { useBookingRoom, useLive, useRealtimeEvent } from "./use-realtime";
import { initialTracking, isStale, trackingReducer } from "../lib/tracking";
import type { BookingTracking } from "../lib/types";

export const TRACK_POLL_MS = 10_000;

/**
 * Live pandit position: seeded from the booking, updated by socket events; polls `GET /bookings/:id` every 10 s while
 * the socket is down. `now` ticks every 5 s so the "updated N s ago" and stale flag stay current.
 */
export function useLiveTracking(bookingId: string, seed: BookingTracking | null) {
  const api = useApi();
  const [state, dispatch] = useReducer(trackingReducer, seed, initialTracking);
  const live = useLive();
  const [now, setNow] = useState(() => Date.now());
  useBookingRoom(bookingId);
  useRealtimeEvent("tracking.location", (e) => e.bookingId === bookingId && dispatch({ type: "location", lat: e.lat, lng: e.lng, ts: e.ts }));
  useRealtimeEvent("tracking.eta", (e) => e.bookingId === bookingId && dispatch({ type: "eta", etaMinutes: e.etaMinutes, distanceKm: e.distanceKm }));
  useRealtimeEvent("tracking.stale", (e) => e.bookingId === bookingId && dispatch({ type: "stale" }));

  const dispatchRef = useRef(dispatch);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (live) return;
    let alive = true;
    const poll = async () => {
      try {
        const b = await api.bookings.get(bookingId);
        const p = b.tracking?.lastPoint;
        if (alive && p) dispatchRef.current({ type: "location", lat: p.lat, lng: p.lng, ts: p.ts });
        if (alive && b.tracking?.etaMinutes != null) dispatchRef.current({ type: "eta", etaMinutes: b.tracking.etaMinutes, distanceKm: 0 });
      } catch {
        /* keep the last known state */
      }
    };
    void poll();
    const id = setInterval(poll, TRACK_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [live, api, bookingId]);

  return { state, live, stale: isStale(state, now), ageMs: state.point ? Math.max(0, now - Date.parse(state.point.ts)) : null };
}

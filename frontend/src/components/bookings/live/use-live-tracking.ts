"use client";

import { useState } from "react";
import { useRealtimeEvent } from "@/components/realtime/realtime-provider";
import type { BookingTracking } from "@/lib/api/bookings";
import { useNow } from "../use-now";

/** No location for this long while the pandit is travelling counts as stale (matches the server's 90 s). */
export const STALE_AFTER_MS = 90_000;

export interface LiveTracking {
  lastPoint: { lat: number; lng: number; ts: string } | null;
  etaMinutes: number | null;
  distanceKm: number | null;
  /** The server said so, or the last point is older than 90 s. */
  stale: boolean;
  /** Milliseconds since the last point, or null without one. */
  ageMs: number | null;
}

interface Live {
  bookingId: string;
  point: { lat: number; lng: number; ts: string } | null;
  eta: number | null;
  distanceKm: number | null;
  staleFlag: boolean;
}
const EMPTY = (bookingId: string): Live => ({
  bookingId,
  point: null,
  eta: null,
  distanceKm: null,
  staleFlag: false,
});

const newer = <T extends { ts: string }>(a: T | null, b: T | null): T | null =>
  a && b ? (Date.parse(a.ts) >= Date.parse(b.ts) ? a : b) : (a ?? b);

/**
 * Merges what the booking read says (`polled`, the HTTP fallback) with live `tracking.*` events
 * from the booking room: the newest point wins, and staleness is also derived from the clock so
 * it works without the socket.
 */
export function useLiveTracking(
  bookingId: string,
  polled: BookingTracking | null,
  active: boolean,
): LiveTracking {
  const [live, setLive] = useState<Live>(EMPTY(bookingId));
  const now = useNow(active, 15_000);
  const current = live.bookingId === bookingId ? live : EMPTY(bookingId);

  const update = (patch: Partial<Live>) =>
    setLive((prev) => ({
      ...(prev.bookingId === bookingId ? prev : EMPTY(bookingId)),
      ...patch,
    }));
  useRealtimeEvent("tracking.location", (e) => {
    if (e.bookingId === bookingId)
      update({ point: { lat: e.lat, lng: e.lng, ts: e.ts }, staleFlag: false });
  });
  useRealtimeEvent("tracking.eta", (e) => {
    if (e.bookingId === bookingId)
      update({ eta: e.etaMinutes, distanceKm: e.distanceKm });
  });
  useRealtimeEvent("tracking.stale", (e) => {
    if (e.bookingId === bookingId) update({ staleFlag: true });
  });

  const lastPoint = newer(polled?.lastPoint ?? null, current.point);
  const ageMs = lastPoint ? Math.max(0, now.getTime() - Date.parse(lastPoint.ts)) : null;
  return {
    lastPoint,
    etaMinutes: current.eta ?? polled?.etaMinutes ?? null,
    distanceKm: current.distanceKm,
    stale: current.staleFlag || (ageMs !== null && ageMs > STALE_AFTER_MS),
    ageMs,
  };
}

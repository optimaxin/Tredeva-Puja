import type { BookingTracking } from "./types";

/** No location for this long means the pandit's phone is probably offline (web uses the same 90 s). */
export const STALE_AFTER_MS = 90_000;

export interface TrackingState {
  point: { lat: number; lng: number; ts: string } | null;
  etaMinutes: number | null;
  distanceKm: number | null;
  /** Set by a `tracking.stale` event; cleared by the next location. */
  staleFlag: boolean;
}

export const initialTracking = (t: BookingTracking | null): TrackingState => ({
  point: t?.lastPoint ?? null,
  etaMinutes: t?.etaMinutes ?? null,
  distanceKm: null,
  staleFlag: false,
});

export type TrackingEvent =
  | { type: "location"; lat: number; lng: number; ts: string }
  | { type: "eta"; etaMinutes: number; distanceKm: number }
  | { type: "stale" };

export function trackingReducer(state: TrackingState, e: TrackingEvent): TrackingState {
  switch (e.type) {
    case "location": {
      // Ignore a point older than the one we hold (socket events can arrive after an HTTP refresh).
      if (state.point && Date.parse(e.ts) < Date.parse(state.point.ts)) return state;
      return { ...state, point: { lat: e.lat, lng: e.lng, ts: e.ts }, staleFlag: false };
    }
    case "eta":
      return { ...state, etaMinutes: e.etaMinutes, distanceKm: e.distanceKm };
    case "stale":
      return { ...state, staleFlag: true };
  }
}

export function ageMs(state: TrackingState, nowMs: number): number | null {
  if (!state.point) return null;
  const t = Date.parse(state.point.ts);
  return Number.isFinite(t) ? Math.max(0, nowMs - t) : null;
}

export function isStale(state: TrackingState, nowMs: number): boolean {
  const age = ageMs(state, nowMs);
  return state.staleFlag || (age !== null && age > STALE_AFTER_MS);
}

export function ageLabel(ms: number): { unit: "seconds" | "minutes"; value: number } {
  const s = Math.floor(ms / 1000);
  return s < 60 ? { unit: "seconds", value: s } : { unit: "minutes", value: Math.floor(s / 60) };
}

/** URL that opens the pandit's position in the phone's maps app (the map view itself is not embedded: see README). */
export function mapsUrl(p: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
}

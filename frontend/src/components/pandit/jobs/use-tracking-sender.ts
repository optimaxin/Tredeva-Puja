"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  useRealtimeClient,
  useRealtimeStatus,
} from "@/components/realtime/realtime-provider";
import { RealtimeError } from "@/lib/realtime/client";

/** One ping about every 5 s (docs/PHASE6_CONTRACT.md decision 10). */
export const PING_INTERVAL_MS = 5000;
/** The server rejects fixes less accurate than this. */
export const MAX_ACCURACY_M = 500;

export type SenderState =
  | "off" // not tracking (wrong status or screen closed)
  | "starting" // waiting for the first fix
  | "sending"
  | "denied" // the user (or browser) blocked location
  | "unavailable" // no fix available (GPS off, no signal)
  | "unsupported" // no Geolocation API
  | "weak" // accuracy worse than the server accepts
  | "offline"; // the live connection is down: pings cannot be sent

export interface TrackingSender {
  state: SenderState;
  /** Epoch ms of the last ping the server acknowledged. */
  lastSentAt: number | null;
  /** True while the screen wake lock is held. */
  awake: boolean;
  /** Ask the browser for location again (after the user changed the permission). */
  retry: () => void;
}

interface Fix {
  lat: number;
  lng: number;
  accuracy: number | undefined;
}

/**
 * Shares the pandit's location while `active` (en route or arrived) and the screen using this
 * hook is mounted: it watches the position, sends the latest fix about every 5 s through the
 * socket, and asks for a screen wake lock so the phone does not sleep mid-journey. When `active`
 * turns false (or on unmount) everything stops: no watcher, no timer, no wake lock.
 *
 * There is no HTTP fallback for pings in the contract, so while the socket is down the state is
 * `offline` and the newest fix is sent as soon as it is back.
 */
export function useTrackingSender(bookingId: string, active: boolean): TrackingSender {
  const client = useRealtimeClient();
  const connected = useRealtimeStatus() === "connected";
  const [state, setState] = useState<SenderState>("off");
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [awake, setAwake] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fix = useRef<Fix | null>(null);
  const live = useRef({ client, connected });
  useEffect(() => {
    live.current = { client, connected };
  });

  // Location watcher.
  useEffect(() => {
    if (!active) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      const id = setTimeout(() => setState("unsupported"), 0);
      return () => clearTimeout(id);
    }
    fix.current = null;
    const starting = setTimeout(() => setState("starting"), 0);
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        fix.current = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Number.isFinite(position.coords.accuracy)
            ? position.coords.accuracy
            : undefined,
        };
      },
      (error) => {
        fix.current = null;
        setState(error.code === 1 ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20_000 },
    );
    return () => {
      clearTimeout(starting);
      navigator.geolocation.clearWatch(watchId);
      fix.current = null;
      setState("off");
    };
  }, [active, attempt]);

  // Ping timer.
  useEffect(() => {
    if (!active) return;
    let inFlight = false;
    const timer = setInterval(() => {
      const current = fix.current;
      const { client: rt, connected: up } = live.current;
      if (!current || inFlight) return;
      if (current.accuracy !== undefined && current.accuracy > MAX_ACCURACY_M) {
        setState("weak");
        return;
      }
      if (!rt || !up) {
        setState("offline");
        return;
      }
      inFlight = true;
      const sentAt = Date.now();
      rt.sendPing({
        bookingId,
        lat: current.lat,
        lng: current.lng,
        ...(current.accuracy !== undefined
          ? { accuracy: Math.round(current.accuracy) }
          : {}),
        ts: sentAt,
      })
        .then(
          () => {
            setLastSentAt(sentAt);
            setState("sending");
          },
          (e: unknown) => {
            // TRACKING_NOT_ACTIVE: the status moved on; the job refresh will switch tracking off.
            if (!(e instanceof RealtimeError) || e.code !== "TRACKING_NOT_ACTIVE")
              setState("offline");
          },
        )
        .finally(() => {
          inFlight = false;
        });
    }, PING_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, bookingId, attempt]);

  // Screen wake lock (re-requested when the tab becomes visible again; the browser drops it when hidden).
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      navigator.wakeLock.request("screen").then(
        (lock) => {
          if (cancelled) return void lock.release().catch(() => undefined);
          sentinel = lock;
          setAwake(true);
          lock.addEventListener("release", () => setAwake(false));
        },
        () => setAwake(false),
      );
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && (!sentinel || sentinel.released))
        acquire();
    };
    acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
      setAwake(false);
    };
  }, [active]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state: active ? state : "off", lastSentAt, awake, retry };
}

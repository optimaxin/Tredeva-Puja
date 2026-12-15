"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { LibraryApi } from "@/lib/api/library";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  MAX_MEDIA_RECOVERIES,
  MAX_NETWORK_RETRIES,
  classifyHlsError,
  type HlsErrorLike,
} from "@/lib/library/player/hls-errors";
import { createProgressSaver, type ProgressSaver } from "@/lib/library/player/progress";
import {
  AUTO_LEVEL,
  qualityOptions,
  type QualityOption,
} from "@/lib/library/player/quality";
import { resumePositionMs } from "@/lib/library/player/resume";
import {
  MAX_REFRESH_FAILURES,
  mayRefreshOn403,
  msUntilRefresh,
  planRefresh,
} from "@/lib/library/player/token";
import { playbackSource } from "@/lib/library/player/source";
import type { PlaybackAnswer, PremiumRequiredDetails } from "@/lib/library/types";
import {
  NATIVE_HLS_TYPE,
  defaultHlsLoader,
  type HlsInstance,
  type HlsLoader,
} from "./hls-loader";

const MAX_TIMER_MS = 2_147_483_647;

export type PlayerStatus =
  | "loading"
  | "ready"
  /** 402 PREMIUM_REQUIRED: a paywall, never a player error. */
  | "paywall"
  /** 401 on a premium video. */
  | "signin"
  /** 404 / 409 VIDEO_NOT_READY. */
  | "unavailable"
  | "error";

export interface PlayerState {
  status: PlayerStatus;
  error: unknown;
  plans: NonNullable<PremiumRequiredDetails["plans"]>;
  positionMs: number;
  durationMs: number;
  playing: boolean;
  ended: boolean;
  buffering: boolean;
  qualities: QualityOption[];
  /** hls.js level index; -1 = automatic. */
  quality: number;
  /** Height currently playing (auto mode label). */
  activeHeight: number | null;
  /** The token was renewed after a 403 or before expiry (shown briefly as "reconnecting"). */
  refreshing: boolean;
  setQuality: (index: number) => void;
  toggle: () => void;
  seekToMs: (ms: number) => void;
  seekByMs: (deltaMs: number) => void;
  retry: () => void;
}

/**
 * The player's brain. It owns hls.js (or the browser's native HLS in Safari), the playback token
 * lifecycle, resume, progress saving and the 403 refresh. The rules themselves are pure modules
 * under lib/library/player; this hook only wires them to the media element and the API.
 */
export function usePlayer({
  slug,
  durationSeconds,
  api,
  authenticated,
  videoRef,
  loadHls = defaultHlsLoader,
  now = Date.now,
}: {
  slug: string;
  /** From the video detail, used for resume rules before the media reports its own duration. */
  durationSeconds: number;
  api: Pick<LibraryApi, "playback" | "saveProgress">;
  authenticated: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  loadHls?: HlsLoader;
  now?: () => number;
}): PlayerState {
  const [status, setStatus] = useState<PlayerStatus>("loading");
  const [error, setError] = useState<unknown>(null);
  const [plans, setPlans] = useState<PlayerState["plans"]>([]);
  const [first, setFirst] = useState<PlaybackAnswer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(durationSeconds * 1000);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [quality, setQualityState] = useState(AUTO_LEVEL);
  const [activeHeight, setActiveHeight] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const hlsRef = useRef<HlsInstance | null>(null);
  const native = useRef(false);
  const saver = useRef<ProgressSaver>(createProgressSaver());
  const expiry = useRef<string | null>(null);
  const lastRefreshAt = useRef<number | null>(null);
  const refreshFailures = useRef(0);
  const refreshing$ = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRef = useRef(authenticated);
  useEffect(() => {
    authRef.current = authenticated;
  });
  const scheduleRef = useRef<() => void>(() => {});
  const refreshRef = useRef<(why: "expiry" | "forbidden") => Promise<void>>(
    async () => {},
  );

  // ---- 1. ask for playback -------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    api.playback(slug).then(
      (answer) => {
        if (cancelled) return;
        try {
          expiry.current = playbackSource(answer).expiresAt;
        } catch (err) {
          setError(err instanceof Error ? err : new Error("playback source rejected"));
          return setStatus("error");
        }
        setFirst(answer);
      },
      (e: unknown) => {
        if (cancelled) return;
        if (isIdentityApiError(e)) {
          if (e.status === 402 || e.code === "PREMIUM_REQUIRED") {
            const details = e.details as PremiumRequiredDetails | undefined;
            setPlans(details?.plans ?? []);
            return setStatus("paywall");
          }
          if (e.status === 401 || e.code === "UNAUTHENTICATED")
            return setStatus("signin");
          if (
            e.code === "VIDEO_NOT_READY" ||
            e.code === "VIDEO_NOT_FOUND" ||
            e.status === 404
          )
            return setStatus("unavailable");
        }
        setError(e);
        setStatus("error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, slug, attempt]);

  // ---- helpers -----------------------------------------------------------------------
  const flush = useCallback(
    (reason: "pause" | "unload" | "ended") => {
      const v = videoRef.current;
      if (!v || !authRef.current) return;
      const duration =
        (Number.isFinite(v.duration) ? v.duration : durationSeconds) * 1000;
      const payload = saver.current.offer({
        nowMs: now(),
        positionMs: v.currentTime * 1000,
        durationMs: duration,
        reason,
      });
      if (payload) void api.saveProgress(slug, payload).catch(() => undefined);
    },
    [api, durationSeconds, now, slug, videoRef],
  );

  const scheduleProactive = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!expiry.current) return;
    const wait = msUntilRefresh(expiry.current, now());
    if (wait === null) return;
    // At least 30 s (a token that is already inside the skew must not cause a refresh loop) and at most
    // the setTimeout ceiling (a larger value fires at once); a clamped timer simply re-arms itself.
    const delay = Math.min(Math.max(wait, 30_000), MAX_TIMER_MS);
    timer.current = setTimeout(() => {
      const left = expiry.current ? msUntilRefresh(expiry.current, now()) : null;
      if (left !== null && left > 30_000) scheduleRef.current();
      else void refreshRef.current("expiry");
    }, delay);
  }, [now]);

  const refresh = useCallback(
    async (why: "expiry" | "forbidden") => {
      const v = videoRef.current;
      if (!v || refreshing$.current) return;
      if (
        why === "forbidden" &&
        !mayRefreshOn403({
          lastRefreshAtMs: lastRefreshAt.current,
          nowMs: now(),
          failures: refreshFailures.current,
        })
      ) {
        if (refreshFailures.current >= MAX_REFRESH_FAILURES) {
          setError(new Error("playback token refresh failed"));
          setStatus("error");
        }
        return;
      }
      refreshing$.current = true;
      setRefreshing(true);
      lastRefreshAt.current = now();
      const plan = planRefresh(v.currentTime * 1000, v.paused);
      try {
        const answer = await api.playback(slug);
        const source = playbackSource(answer);
        refreshFailures.current = 0;
        expiry.current = source.expiresAt;
        const hls = hlsRef.current;
        if (hls) {
          hls.loadSource(source.url);
          hls.startLoad(plan.positionMs / 1000);
        } else {
          v.src = source.url;
          v.currentTime = plan.positionMs / 1000;
        }
        if (plan.wasPlaying) void v.play?.()?.catch?.(() => undefined);
        scheduleProactive();
      } catch (e) {
        if (
          isIdentityApiError(e) &&
          (e.status === 402 || e.code === "PREMIUM_REQUIRED")
        ) {
          // The subscription lapsed mid-play: the paywall, not an error.
          v.pause?.();
          setPlans((e.details as PremiumRequiredDetails | undefined)?.plans ?? []);
          setStatus("paywall");
        } else {
          refreshFailures.current += 1;
          if (refreshFailures.current >= MAX_REFRESH_FAILURES) {
            setError(e);
            setStatus("error");
          }
        }
      } finally {
        refreshing$.current = false;
        setRefreshing(false);
      }
    },
    [api, now, scheduleProactive, slug, videoRef],
  );
  useEffect(() => {
    refreshRef.current = refresh;
    scheduleRef.current = scheduleProactive;
  }, [refresh, scheduleProactive]);

  // ---- 2. attach the media ----------------------------------------------------------
  useEffect(() => {
    const video = videoRef.current;
    if (!first || !video) return;
    let disposed = false;
    const startSec =
      resumePositionMs({
        savedMs: first.startPositionMs,
        durationMs: durationSeconds * 1000,
      }) / 1000;
    saver.current = createProgressSaver();
    lastRefreshAt.current = null;
    refreshFailures.current = 0;
    let mediaRecoveries = 0;
    let networkRetries = 0;

    const onMeta = () => {
      if (Number.isFinite(video.duration) && video.duration > 0)
        setDurationMs(video.duration * 1000);
      if (native.current && startSec > 0 && video.currentTime < 1)
        video.currentTime = startSec;
    };
    const onTime = () => {
      setPositionMs(video.currentTime * 1000);
      if (!authRef.current) return;
      const duration =
        (Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : durationSeconds) * 1000;
      const payload = saver.current.offer({
        nowMs: now(),
        positionMs: video.currentTime * 1000,
        durationMs: duration,
        reason: "tick",
      });
      if (payload) void api.saveProgress(slug, payload).catch(() => undefined);
    };
    const onPlay = () => {
      setPlaying(true);
      setEnded(false);
    };
    const onPause = () => {
      setPlaying(false);
      if (!video.ended) flush("pause");
    };
    const onEnded = () => {
      setPlaying(false);
      setEnded(true);
      flush("ended");
    };
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => setBuffering(false);
    const onNativeError = () => {
      // Safari reports an expired token as a media error; one guarded refresh, else a real error.
      if (native.current) void refresh("forbidden");
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush("unload");
    };
    const onPageHide = () => flush("unload");

    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("durationchange", onMeta);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onEnded);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("error", onNativeError);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);

    (async () => {
      let Hls;
      try {
        Hls = await loadHls();
      } catch {
        Hls = null;
      }
      if (disposed) return;
      if (Hls && Hls.isSupported()) {
        const hls = new Hls({
          startPosition: startSec > 0 ? startSec : -1,
          enableWorker: true,
        });
        hlsRef.current = hls;
        native.current = false;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          setQualities(qualityOptions(hls.levels));
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, ((_e: string, data: { level: number }) => {
          setActiveHeight(hls.levels[data.level]?.height ?? null);
        }) as never);
        hls.on(Hls.Events.ERROR, ((_e: string, data: HlsErrorLike) => {
          const action = classifyHlsError(data);
          if (action === "refresh-token") void refresh("forbidden");
          else if (action === "retry-network") {
            if (++networkRetries <= MAX_NETWORK_RETRIES) hls.startLoad();
            else {
              setError(new Error(data.details ?? "network"));
              setStatus("error");
            }
          } else if (action === "recover-media") {
            if (++mediaRecoveries <= MAX_MEDIA_RECOVERIES) hls.recoverMediaError();
            else {
              setError(new Error(data.details ?? "media"));
              setStatus("error");
            }
          } else if (action === "fail") {
            setError(new Error(data.details ?? "player"));
            setStatus("error");
          }
        }) as never);
        hls.attachMedia(video);
        hls.loadSource(playbackSource(first).url);
        setStatus("ready");
      } else if (video.canPlayType(NATIVE_HLS_TYPE)) {
        native.current = true;
        video.src = playbackSource(first).url;
        setStatus("ready");
      } else {
        setError(new Error("HLS is not supported in this browser"));
        setStatus("error");
      }
      scheduleProactive();
    })();

    return () => {
      disposed = true;
      flush("unload");
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("durationchange", onMeta);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("error", onNativeError);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      native.current = false;
    };
    // `first` is set once per attempt; the rest are stable for the page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);

  // ---- actions -----------------------------------------------------------------------
  const setQuality = useCallback((index: number) => {
    if (hlsRef.current) hlsRef.current.currentLevel = index;
    setQualityState(index);
  }, []);

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) void v.play?.()?.catch?.(() => undefined);
    else v.pause?.();
  }, [videoRef]);

  const seekToMs = useCallback(
    (ms: number) => {
      const v = videoRef.current;
      if (!v) return;
      const max =
        Number.isFinite(v.duration) && v.duration > 0 ? v.duration * 1000 : Infinity;
      const target = Math.max(0, Math.min(ms, max));
      v.currentTime = target / 1000;
      setPositionMs(target);
      setEnded(false);
    },
    [videoRef],
  );

  const seekByMs = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (v) seekToMs(v.currentTime * 1000 + delta);
    },
    [seekToMs, videoRef],
  );

  const retry = useCallback(() => {
    setFirst(null);
    setStatus("loading");
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return {
    status,
    error,
    plans,
    positionMs,
    durationMs,
    playing,
    ended,
    buffering,
    qualities,
    quality,
    activeHeight,
    refreshing,
    setQuality,
    toggle,
    seekToMs,
    seekByMs,
    retry,
  };
}

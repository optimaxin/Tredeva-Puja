"use client";

import {
  BookmarkPlusIcon,
  LanguagesIcon,
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Select } from "@/components/ui/field";
import { libraryApi, type LibraryApi } from "@/lib/api/library";
import {
  activeMantra,
  activeStepIndex,
  nextStepStart,
  previousStepStart,
  sortByStart,
  type MantraLanguage,
} from "@/lib/library/player/markers";
import { formatClock } from "@/lib/library/player/format";
import type { RelatedAnswer, VideoDetail } from "@/lib/library/types";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { BookmarksPanel } from "./bookmarks-panel";
import { EndScreen } from "./end-screen";
import type { HlsLoader } from "./hls-loader";
import { MantraOverlay } from "./mantra-overlay";
import { PaywallCard, PlayerError, SignInCard, UnavailableCard } from "./player-gates";
import { StepList } from "./step-list";
import { usePlayer } from "./use-player";

const SEEK_STEP_MS = 5000;
const LANG_KEY = "library.mantraLanguage";

// The language choice is remembered in localStorage. useSyncExternalStore keeps the server and the
// first client render on the page's own language, then switches to the stored choice.
const langListeners = new Set<() => void>();
function subscribeLang(cb: () => void) {
  langListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    langListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
function readStoredLanguage(): MantraLanguage | null {
  try {
    const v = window.localStorage.getItem(LANG_KEY);
    return v === "hi" || v === "en" ? v : null;
  } catch {
    return null;
  }
}
function storeLanguage(next: MantraLanguage) {
  try {
    window.localStorage.setItem(LANG_KEY, next);
  } catch {
    /* a private window: the choice just does not persist (the in-memory override below covers it) */
  }
  langListeners.forEach((l) => l());
}

/**
 * The library player: video, mantra overlay synced to the markers, controls (play, seek, quality,
 * language, bookmark, fullscreen), keyboard shortcuts, the step list and bookmarks beside it, and
 * the end screen. Playback rules live in lib/library/player; hls.js is loaded lazily.
 */
export function VideoPlayerSection({
  video,
  api = libraryApi,
  loadHls,
  now,
}: {
  video: VideoDetail;
  api?: LibraryApi;
  /** Injectable for tests. */
  loadHls?: HlsLoader;
  now?: () => number;
}) {
  const t = useTranslations("library.player");
  const locale = useLocale();
  const { status: sessionStatus } = useSession();
  const authenticated = sessionStatus === "authenticated";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const player = usePlayer({
    slug: video.slug,
    durationSeconds: video.durationSeconds,
    api,
    authenticated,
    videoRef,
    loadHls,
    now,
  });

  const steps = useMemo(() => sortByStart(video.markers.steps), [video.markers.steps]);
  const mantras = useMemo(
    () => sortByStart(video.markers.mantras),
    [video.markers.mantras],
  );
  const stepIndex = activeStepIndex(steps, player.positionMs);
  const mantra = activeMantra(mantras, player.positionMs);

  const stored = useSyncExternalStore(subscribeLang, readStoredLanguage, () => null);
  const [override, setOverride] = useState<MantraLanguage | null>(null);
  const language: MantraLanguage = override ?? stored ?? (locale === "hi" ? "hi" : "en");
  const toggleLanguage = () => {
    const next: MantraLanguage = language === "hi" ? "en" : "hi";
    setOverride(next);
    storeLanguage(next);
  };

  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () =>
      setFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };
  const toggleFullscreen = () => {
    const c = containerRef.current;
    const v = videoRef.current as
      (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (c?.requestFullscreen) void c.requestFullscreen().catch(() => undefined);
    else v?.webkitEnterFullscreen?.(); // iPhone: only the video itself can go fullscreen
  };

  // Related videos and upsell: fetched once, when the video ends.
  const [related, setRelated] = useState<RelatedAnswer | null>(null);
  const relatedRequested = useRef(false);
  useEffect(() => {
    if (!player.ended || relatedRequested.current) return;
    relatedRequested.current = true;
    api.related(video.slug).then(setRelated, () => undefined);
  }, [player.ended, api, video.slug]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("input, select, textarea")) return;
    const onButton = !!target.closest("button, a");
    switch (e.key) {
      case " ":
      case "k":
        if (onButton && e.key === " ") return; // a focused button handles Space itself
        e.preventDefault();
        player.toggle();
        break;
      case "ArrowLeft":
        e.preventDefault();
        if (e.shiftKey) player.seekToMs(previousStepStart(steps, player.positionMs));
        else player.seekByMs(-SEEK_STEP_MS);
        break;
      case "ArrowRight": {
        e.preventDefault();
        if (e.shiftKey) {
          const next = nextStepStart(steps, player.positionMs);
          if (next !== null) player.seekToMs(next);
        } else player.seekByMs(SEEK_STEP_MS);
        break;
      }
      case "m":
        toggleMute();
        break;
      case "f":
        toggleFullscreen();
        break;
      case "l":
        toggleLanguage();
        break;
    }
  };

  const gated =
    player.status === "paywall" ||
    player.status === "signin" ||
    player.status === "unavailable";
  const returnTo = `/library/${video.slug}`;
  const durationMs = player.durationMs || video.durationSeconds * 1000;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-3">
        {player.status === "paywall" ? <PaywallCard plans={player.plans} /> : null}
        {player.status === "signin" ? <SignInCard returnTo={returnTo} /> : null}
        {player.status === "unavailable" ? <UnavailableCard /> : null}
        {!gated ? (
          <div
            ref={containerRef}
            tabIndex={0}
            role="group"
            aria-label={t("region")}
            onKeyDown={onKeyDown}
            className="surface-dark relative aspect-video w-full overflow-hidden rounded-lg bg-indigo-deep outline-offset-2"
          >
            <video
              ref={videoRef}
              playsInline
              preload="metadata"
              poster={video.posterUrl ?? undefined}
              onClick={player.toggle}
              className="size-full bg-indigo-deep object-contain"
            />
            <MantraOverlay mantra={mantra} language={language} />
            {player.status === "loading" || player.buffering || player.refreshing ? (
              <p
                role="status"
                className="absolute top-3 left-3 z-10 rounded-pill bg-indigo-deep/80 px-3 py-1 type-label text-on-dark"
              >
                {player.refreshing ? t("reconnecting") : t("loading")}
              </p>
            ) : null}
            {player.status === "error" ? (
              <PlayerError error={player.error} onRetry={player.retry} />
            ) : null}
            {player.ended ? (
              <EndScreen
                related={related}
                onReplay={() => {
                  player.seekToMs(0);
                  player.toggle();
                }}
              />
            ) : null}

            <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-1 bg-gradient-to-t from-indigo-deep/90 to-transparent px-2 pt-6 pb-1 sm:px-3">
              <div className="relative">
                <input
                  type="range"
                  aria-label={t("seek")}
                  aria-valuetext={`${formatClock(player.positionMs)} / ${formatClock(durationMs)}`}
                  min={0}
                  max={Math.max(1000, durationMs)}
                  step={1000}
                  value={Math.min(player.positionMs, Math.max(1000, durationMs))}
                  onChange={(e) => player.seekToMs(Number(e.target.value))}
                  className="h-6 w-full cursor-pointer accent-gold"
                />
                {steps.map((s) => (
                  <span
                    key={s.id}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 h-2 w-0.5 -translate-y-1/2 bg-saffron"
                    style={{
                      left: `${Math.min(100, (s.startMs / Math.max(1, durationMs)) * 100)}%`,
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 text-on-dark">
                <ControlButton
                  onClick={player.toggle}
                  label={player.playing ? t("pause") : t("play")}
                >
                  {player.playing ? (
                    <PauseIcon aria-hidden="true" className="size-6" />
                  ) : (
                    <PlayIcon aria-hidden="true" className="size-6" />
                  )}
                </ControlButton>
                <ControlButton
                  onClick={toggleMute}
                  label={muted ? t("unmute") : t("mute")}
                >
                  {muted ? (
                    <VolumeXIcon aria-hidden="true" className="size-6" />
                  ) : (
                    <Volume2Icon aria-hidden="true" className="size-6" />
                  )}
                </ControlButton>
                <span className="px-1 type-label tabular-nums" aria-hidden="true">
                  {formatClock(player.positionMs)} / {formatClock(durationMs)}
                </span>
                <span className="flex-1" />
                {player.qualities.length > 1 ? (
                  <>
                    <label htmlFor="player-quality" className="sr-only">
                      {t("quality")}
                    </label>
                    <Select
                      id="player-quality"
                      value={String(player.quality)}
                      onChange={(e) => player.setQuality(Number(e.target.value))}
                      className="!min-h-11 !w-auto !py-1 !pr-9 !pl-3 text-sm"
                    >
                      {player.qualities.map((q) => (
                        <option key={q.index} value={q.index}>
                          {q.height === null
                            ? player.quality === -1 && player.activeHeight
                              ? t("autoWith", { height: player.activeHeight })
                              : t("auto")
                            : `${q.height}p`}
                        </option>
                      ))}
                    </Select>
                  </>
                ) : null}
                <ControlButton
                  onClick={toggleLanguage}
                  label={t("language", {
                    language: language === "hi" ? t("languageHi") : t("languageEn"),
                  })}
                  pressed={language === "en"}
                >
                  <LanguagesIcon aria-hidden="true" className="size-6" />
                  <span aria-hidden="true" className="type-label">
                    {language === "hi" ? "हि" : "EN"}
                  </span>
                </ControlButton>
                <ControlButton
                  onClick={toggleFullscreen}
                  label={fullscreen ? t("exitFullscreen") : t("fullscreen")}
                >
                  {fullscreen ? (
                    <MinimizeIcon aria-hidden="true" className="size-6" />
                  ) : (
                    <MaximizeIcon aria-hidden="true" className="size-6" />
                  )}
                </ControlButton>
              </div>
            </div>
          </div>
        ) : null}
        {!gated ? (
          <p className="type-body-sm text-ctx-muted">
            <BookmarkPlusIcon aria-hidden="true" className="mr-1 inline size-4" />
            {t("shortcuts")}
          </p>
        ) : null}
      </div>

      {!gated ? (
        <aside className="flex min-w-0 flex-col gap-4">
          <StepList
            steps={steps}
            activeIndex={stepIndex}
            onSeek={player.seekToMs}
            onPrevious={() =>
              player.seekToMs(previousStepStart(steps, player.positionMs))
            }
            onNext={() => {
              const next = nextStepStart(steps, player.positionMs);
              if (next !== null) player.seekToMs(next);
            }}
          />
          <BookmarksPanel
            slug={video.slug}
            api={api}
            authenticated={authenticated}
            positionMs={player.positionMs}
            returnTo={returnTo}
            onJump={player.seekToMs}
          />
        </aside>
      ) : null}
    </div>
  );
}

function ControlButton({
  children,
  label,
  onClick,
  pressed,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-on-dark transition-colors duration-200 hover:bg-on-dark/10 focus-visible:outline-2 focus-visible:outline-gold",
      )}
    >
      {children}
    </button>
  );
}

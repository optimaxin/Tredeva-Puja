"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveApi } from "@/lib/api/live";
import { classifyPublishError, type JoinFailure } from "@/lib/live/errors";
import {
  createQualityMonitor,
  isPoor,
  type ConnectionQualityName,
  type QualityMonitor,
} from "@/lib/live/quality";

export type RoomPhase =
  "idle" | "connecting" | "connected" | "reconnecting" | "ended" | "error";

interface Attachable {
  kind: string;
  attach(el?: HTMLMediaElement): HTMLMediaElement;
  detach(): unknown;
}

/** The slice of livekit-client's `Room` used here (what tests mock). */
export interface VideoRoom {
  on(event: string, listener: (...args: never[]) => void): unknown;
  connect(url: string, token: string): Promise<unknown>;
  disconnect(): unknown;
  localParticipant: {
    setMicrophoneEnabled(enabled: boolean): Promise<unknown>;
    setCameraEnabled(enabled: boolean): Promise<unknown>;
    getTrackPublication?(source: string): { videoTrack?: Attachable } | undefined;
  };
  remoteParticipants: { size: number };
}
export interface VideoLivekitModule {
  Room: new (options?: Record<string, unknown>) => VideoRoom;
  RoomEvent: Record<
    | "TrackSubscribed"
    | "TrackUnsubscribed"
    | "TrackMuted"
    | "TrackUnmuted"
    | "ParticipantConnected"
    | "ParticipantDisconnected"
    | "Reconnecting"
    | "Reconnected"
    | "Disconnected"
    | "ConnectionQualityChanged",
    string
  >;
}
export type VideoLivekitLoader = () => Promise<VideoLivekitModule>;

/** livekit-client is large: load it only when the person joins. */
export const defaultVideoLoader: VideoLivekitLoader = async () =>
  (await import("livekit-client")) as unknown as VideoLivekitModule;

export type FallbackReason = "poor-network" | "camera-denied" | "manual";

export interface VideoRoomState {
  phase: RoomPhase;
  remoteJoined: boolean;
  remoteHasVideo: boolean;
  muted: boolean;
  cameraOn: boolean;
  /** True once the call is audio-only (joined that way, toggled, or dropped by the watchdog). */
  audioOnly: boolean;
  /** Why the call is audio-only when it was not the person's choice at join time. */
  fallback: FallbackReason | null;
  failure: JoinFailure | null;
  error: unknown;
  /** Callback refs for the two <video> elements: tracks attach whenever both sides exist. */
  bindLocalVideo: (el: HTMLVideoElement | null) => void;
  bindRemoteVideo: (el: HTMLVideoElement | null) => void;
  join: (audioOnly: boolean) => Promise<void>;
  leave: () => void;
  toggleMute: () => Promise<void>;
  setAudioOnly: (on: boolean) => Promise<void>;
}

/** How often the watchdog is re-fed the latest quality (it only sees changes otherwise). */
const WATCHDOG_TICK_MS = 2000;

/**
 * Video call over LiveKit (docs/PHASE8_CONTRACT.md decisions 2 and 3): mint a token, join, publish
 * microphone and camera, play the other person. Audio-only is a join option, a manual toggle and an
 * automatic fallback when the connection stays poor. Separate from `useCall` (the Phase 6 audio
 * call), which is left untouched.
 */
export function useVideoRoom(
  bookingId: string,
  api: Pick<LiveApi, "token">,
  loader: VideoLivekitLoader = defaultVideoLoader,
  now: () => number = Date.now,
): VideoRoomState {
  const [phase, setPhase] = useState<RoomPhase>("idle");
  const [remoteJoined, setRemoteJoined] = useState(false);
  const [remoteHasVideo, setRemoteHasVideo] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [audioOnly, setAudioOnlyState] = useState(false);
  const [fallback, setFallback] = useState<FallbackReason | null>(null);
  const [failure, setFailure] = useState<JoinFailure | null>(null);
  const [error, setError] = useState<unknown>(null);

  const localEl = useRef<HTMLVideoElement | null>(null);
  const remoteEl = useRef<HTMLVideoElement | null>(null);
  const localTrack = useRef<Attachable | null>(null);
  const room = useRef<VideoRoom | null>(null);
  const audio = useRef<Set<Attachable>>(new Set());
  const remoteVideo = useRef<Attachable | null>(null);
  const busy = useRef(false);
  const tokenAudioOnly = useRef(false);
  const lastQuality = useRef<ConnectionQualityName>("unknown");
  const monitor = useRef<QualityMonitor>(createQualityMonitor());
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const livekit = useRef<VideoLivekitModule | null>(null);

  const stopWatchdog = () => {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
  };

  const release = useCallback(() => {
    stopWatchdog();
    audio.current.forEach((t) => t.detach());
    audio.current.clear();
    remoteVideo.current?.detach();
    remoteVideo.current = null;
    room.current?.disconnect();
    room.current = null;
  }, []);

  useEffect(() => () => release(), [release]);

  const bindLocalVideo = useCallback((el: HTMLVideoElement | null) => {
    localEl.current = el;
    if (el && localTrack.current) localTrack.current.attach(el);
  }, []);
  const bindRemoteVideo = useCallback((el: HTMLVideoElement | null) => {
    remoteEl.current = el;
    if (el && remoteVideo.current) remoteVideo.current.attach(el);
  }, []);

  const attachLocalCamera = useCallback((r: VideoRoom) => {
    const pub = r.localParticipant.getTrackPublication?.("camera");
    localTrack.current = pub?.videoTrack ?? null;
    if (pub?.videoTrack && localEl.current) pub.videoTrack.attach(localEl.current);
  }, []);

  const dropToAudio = useCallback(async (why: FallbackReason) => {
    const r = room.current;
    if (!r) return;
    try {
      await r.localParticipant.setCameraEnabled(false);
    } catch {
      /* the camera is already off or gone */
    }
    setCameraOn(false);
    setAudioOnlyState(true);
    setFallback(why);
  }, []);

  const join = useCallback(
    async (wantAudioOnly: boolean) => {
      if (busy.current || room.current) return;
      busy.current = true;
      setPhase("connecting");
      setError(null);
      setFailure(null);
      setFallback(null);
      try {
        const [{ url, token, audioOnly: granted }, lk] = await Promise.all([
          api.token(bookingId, wantAudioOnly),
          loader(),
        ]);
        livekit.current = lk;
        tokenAudioOnly.current = wantAudioOnly || granted;
        const r = new lk.Room({ adaptiveStream: true, dynacast: true });
        room.current = r;
        monitor.current = createQualityMonitor();
        lastQuality.current = "unknown";

        r.on(lk.RoomEvent.TrackSubscribed, ((track: Attachable) => {
          if (track.kind === "audio") {
            const el = track.attach();
            el.setAttribute("data-call-audio", "");
            document.body.appendChild(el);
            audio.current.add(track);
          } else if (track.kind === "video") {
            remoteVideo.current = track;
            if (remoteEl.current) track.attach(remoteEl.current);
            setRemoteHasVideo(true);
          }
        }) as never);
        r.on(lk.RoomEvent.TrackUnsubscribed, ((track: Attachable) => {
          track.detach();
          audio.current.delete(track);
          if (track.kind === "video") {
            remoteVideo.current = null;
            setRemoteHasVideo(false);
          }
        }) as never);
        const mute = (muted: boolean) =>
          ((pub: { kind?: string }) => {
            if (pub?.kind === "video") setRemoteHasVideo(!muted);
          }) as never;
        r.on(lk.RoomEvent.TrackMuted, mute(true));
        r.on(lk.RoomEvent.TrackUnmuted, mute(false));
        const sync = () =>
          setRemoteJoined((room.current?.remoteParticipants.size ?? 0) > 0);
        r.on(lk.RoomEvent.ParticipantConnected, sync as never);
        r.on(lk.RoomEvent.ParticipantDisconnected, sync as never);
        r.on(lk.RoomEvent.Reconnecting, (() => setPhase("reconnecting")) as never);
        r.on(lk.RoomEvent.Reconnected, (() => setPhase("connected")) as never);
        r.on(lk.RoomEvent.Disconnected, (() => {
          if (room.current !== r) return;
          release();
          setPhase("ended");
          setRemoteJoined(false);
          setRemoteHasVideo(false);
          setCameraOn(false);
        }) as never);
        r.on(lk.RoomEvent.ConnectionQualityChanged, ((
          quality: string,
          participant: unknown,
        ) => {
          // Only our own connection matters for the fallback.
          if (participant && participant !== (r.localParticipant as unknown)) return;
          lastQuality.current = quality as ConnectionQualityName;
          if (monitor.current.update(lastQuality.current, now()) === "fallback")
            void dropToAudio("poor-network");
        }) as never);

        await r.connect(url, token);
        sync();
        setPhase("connected");
        setAudioOnlyState(tokenAudioOnly.current);
        setMuted(false);

        // Publish the devices. A refusal is reported, never fatal: the person can still listen.
        try {
          await r.localParticipant.setMicrophoneEnabled(true);
        } catch (e) {
          setFailure(classifyPublishError(e, { camera: false }));
          setMuted(true);
        }
        if (!tokenAudioOnly.current) {
          try {
            await r.localParticipant.setCameraEnabled(true);
            setCameraOn(true);
            attachLocalCamera(r);
          } catch (e) {
            const kind = classifyPublishError(e, { camera: true });
            setFailure((prev) => prev ?? kind);
            await dropToAudio("camera-denied");
          }
        }

        stopWatchdog();
        tick.current = setInterval(() => {
          if (
            isPoor(lastQuality.current) &&
            monitor.current.update(lastQuality.current, now()) === "fallback"
          )
            void dropToAudio("poor-network");
        }, WATCHDOG_TICK_MS);
      } catch (e) {
        release();
        setError(e);
        setPhase("error");
      } finally {
        busy.current = false;
      }
    },
    [api, attachLocalCamera, bookingId, dropToAudio, loader, now, release],
  );

  const leave = useCallback(() => {
    release();
    setPhase("ended");
    setRemoteJoined(false);
    setRemoteHasVideo(false);
    setCameraOn(false);
  }, [release]);

  const toggleMute = useCallback(async () => {
    const r = room.current;
    if (!r) return;
    const next = !muted;
    try {
      await r.localParticipant.setMicrophoneEnabled(!next);
      setMuted(next);
      if (!next) setFailure((f) => (f === "mic-denied" ? null : f));
    } catch (e) {
      setFailure(classifyPublishError(e, { camera: false }));
    }
  }, [muted]);

  const setAudioOnly = useCallback(
    async (on: boolean) => {
      const r = room.current;
      if (!r) return;
      if (on) {
        await dropToAudio("manual");
        return;
      }
      // Back to video. The audio-only token has no camera grant: join again with a video token.
      if (tokenAudioOnly.current) {
        release();
        setPhase("idle");
        setRemoteJoined(false);
        setRemoteHasVideo(false);
        setCameraOn(false);
        await join(false);
        return;
      }
      try {
        await r.localParticipant.setCameraEnabled(true);
        setCameraOn(true);
        setAudioOnlyState(false);
        setFallback(null);
        monitor.current.reset();
        attachLocalCamera(r);
      } catch (e) {
        setFailure(classifyPublishError(e, { camera: true }));
      }
    },
    [attachLocalCamera, dropToAudio, join, release],
  );

  return {
    phase,
    remoteJoined,
    remoteHasVideo,
    muted,
    cameraOn,
    audioOnly,
    fallback,
    failure,
    error,
    bindLocalVideo,
    bindRemoteVideo,
    join,
    leave,
    toggleMute,
    setAudioOnly,
  };
}

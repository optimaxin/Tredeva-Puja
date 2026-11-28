"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ConversationApi } from "@/lib/api/conversation";

export type CallPhase = "idle" | "connecting" | "active" | "error";

/** The slice of livekit-client's `Room` used here (what tests mock). */
export interface CallRoom {
  on(event: string, listener: (...args: never[]) => void): unknown;
  connect(url: string, token: string): Promise<unknown>;
  disconnect(): unknown;
  localParticipant: { setMicrophoneEnabled(enabled: boolean): Promise<unknown> };
  remoteParticipants: { size: number };
}
export interface LivekitModule {
  Room: new () => CallRoom;
  RoomEvent: Record<
    | "TrackSubscribed"
    | "TrackUnsubscribed"
    | "ParticipantConnected"
    | "ParticipantDisconnected"
    | "Disconnected",
    string
  >;
}
export type LivekitLoader = () => Promise<LivekitModule>;

/** livekit-client is large: load it only when a call starts. */
const defaultLoader: LivekitLoader = async () =>
  (await import("livekit-client")) as unknown as LivekitModule;

/** `error` is the raw thrown value; `micDenied` is split out because it has its own instructions. */
export interface CallState {
  phase: CallPhase;
  /** The other person is in the room. */
  remoteJoined: boolean;
  muted: boolean;
  micDenied: boolean;
  error: unknown;
  start: () => Promise<void>;
  hangUp: () => void;
  toggleMute: () => Promise<void>;
}

const isMicDenied = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === "NotAllowedError" || error.name === "SecurityError");

interface Audio {
  detach(): unknown;
  attach(): HTMLMediaElement;
  kind: string;
}

/**
 * Voice call over LiveKit (docs/PHASE6_CONTRACT.md decision 13): mint a token over HTTP, join the
 * audio-only room, publish the microphone, play remote audio. The token only grants audio.
 */
export function useCall(
  bookingId: string,
  api: Pick<ConversationApi, "callToken">,
  loader: LivekitLoader = defaultLoader,
): CallState {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [remoteJoined, setRemoteJoined] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const room = useRef<CallRoom | null>(null);
  const audio = useRef<Set<Audio>>(new Set());
  const busy = useRef(false);

  const teardown = useCallback(() => {
    audio.current.forEach((track) => track.detach());
    audio.current.clear();
    room.current?.disconnect();
    room.current = null;
    setPhase("idle");
    setRemoteJoined(false);
    setMuted(false);
  }, []);

  useEffect(
    () => () => {
      audio.current.forEach((track) => track.detach());
      room.current?.disconnect();
    },
    [],
  );

  const start = useCallback(async () => {
    if (busy.current || room.current) return;
    busy.current = true;
    setPhase("connecting");
    setError(null);
    setMicDenied(false);
    try {
      const [{ url, token }, lk] = await Promise.all([
        api.callToken(bookingId),
        loader(),
      ]);
      const r = new lk.Room();
      room.current = r;
      r.on(lk.RoomEvent.TrackSubscribed, ((track: Audio) => {
        if (track.kind !== "audio") return;
        const el = track.attach();
        el.setAttribute("data-call-audio", "");
        document.body.appendChild(el);
        audio.current.add(track);
      }) as never);
      r.on(lk.RoomEvent.TrackUnsubscribed, ((track: Audio) => {
        track.detach();
        audio.current.delete(track);
      }) as never);
      const sync = () =>
        setRemoteJoined((room.current?.remoteParticipants.size ?? 0) > 0);
      r.on(lk.RoomEvent.ParticipantConnected, sync as never);
      r.on(lk.RoomEvent.ParticipantDisconnected, sync as never);
      r.on(lk.RoomEvent.Disconnected, (() => {
        if (room.current === r) teardown();
      }) as never);
      await r.connect(url, token);
      sync();
      setPhase("active");
      try {
        await r.localParticipant.setMicrophoneEnabled(true);
      } catch (e) {
        // Listening still works without a microphone: say so instead of dropping the call.
        if (isMicDenied(e)) setMicDenied(true);
        else throw e;
        setMuted(true);
      }
    } catch (e) {
      room.current?.disconnect();
      room.current = null;
      setError(e);
      setPhase("error");
    } finally {
      busy.current = false;
    }
  }, [api, bookingId, loader, teardown]);

  const toggleMute = useCallback(async () => {
    const r = room.current;
    if (!r) return;
    const next = !muted;
    try {
      await r.localParticipant.setMicrophoneEnabled(!next);
      setMuted(next);
      if (!next) setMicDenied(false);
    } catch (e) {
      if (isMicDenied(e)) setMicDenied(true);
    }
  }, [muted]);

  return {
    phase,
    remoteJoined,
    muted,
    micDenied,
    error,
    start,
    hangUp: teardown,
    toggleMute,
  };
}

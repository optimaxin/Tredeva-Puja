/**
 * Phase 8a live-video types (docs/PHASE8_CONTRACT.md decisions 1-5, "Endpoints > Live video").
 * Mirrors the real 8a DTOs (backend/src/modules/live-video). `opensAt`/`closesAt` are ISO strings there; the
 * nullable types are kept so a missing time degrades to "the server decides".
 */

export type LiveState = "scheduled" | "open" | "live" | "ended" | "failed";
export type RecordingState =
  "none" | "starting" | "recording" | "processing" | "ready" | "failed" | "deleted";

/** GET /bookings/:id/live. */
export interface LiveInfo {
  state: LiveState;
  opensAt: string | null;
  closesAt: string | null;
  canJoin: boolean;
  room: string;
  recording: {
    /** False when recording is switched off server-side (`LIVE_RECORDING_ENABLED`): hide the consent checkbox. */
    enabled: boolean;
    customerConsent: boolean;
    panditConsent: boolean;
    state: RecordingState;
  };
}

/** POST .../live/token. */
export interface LiveToken {
  url: string;
  token: string;
  room: string;
  expiresAt: string;
  audioOnly: boolean;
}

export type NetworkVerdict = "good" | "audio_only" | "poor";
export type RecommendedMode = "video" | "audio";

export interface NetworkMeasurement {
  downKbps: number;
  upKbps: number;
  rttMs: number;
}

/** POST .../live/network-check. */
export interface NetworkCheckAnswer {
  verdict: NetworkVerdict;
  recommendedMode: RecommendedMode;
}

/** GET /bookings/:id/live/recording. */
export interface RecordingAnswer {
  url: string;
  expiresAt: string;
}

/** 409 LIVE_NOT_OPEN `details`. */
export interface LiveNotOpenDetails {
  opensAt?: string;
}

// ---------------------------------------------------------------------------------------
// Admin (bookings.manage). Mirrors backend/src/modules/live-video/live-video-admin.service.ts.
// ---------------------------------------------------------------------------------------

export interface AdminLiveRecording {
  customerConsent: boolean;
  panditConsent: boolean;
  state: RecordingState;
  durationSeconds: number | null;
  expiresAt: string | null;
}
export interface AdminLiveRow {
  bookingId: string;
  bookingCode: string;
  bookingStatus: string;
  scheduledFor: string;
  durationMinutes: number;
  room: string;
  state: LiveState;
  openedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  customerJoinedAt: string | null;
  panditJoinedAt: string | null;
  recording: AdminLiveRecording;
  createdAt: string;
}
export interface AdminLivePage {
  items: AdminLiveRow[];
  nextCursor: string | null;
}
export interface AdminLiveEvent {
  id: number;
  kind: string;
  actorId: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}
export interface AdminNetworkCheck {
  id: string;
  userId: string;
  downKbps: number;
  upKbps: number;
  rttMs: number;
  verdict: NetworkVerdict;
  createdAt: string;
}
export interface AdminLiveDetail extends AdminLiveRow {
  events: AdminLiveEvent[];
  networkChecks: AdminNetworkCheck[];
}

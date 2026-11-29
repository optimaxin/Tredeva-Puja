import type { TempleBookingView } from "./types";

/**
 * The stream is embedded ONLY from a URL the API returned, and only after a second, client-side
 * check (defence in depth; the server already normalises to an allowlisted embed URL, decision 10):
 * https, no credentials, no query string passthrough beyond what YouTube's embed needs (none), and
 * a host/path on the allowlist. Anything else is not rendered.
 *
 * LiveKit: NEXT_PUBLIC_LIVEKIT_EMBED_HOST (a bare host, build time) is allowed when configured.
 */
const YOUTUBE_HOSTS = new Set([
  "www.youtube.com",
  "youtube.com",
  "www.youtube-nocookie.com",
]);
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

export function liveKitEmbedHost(
  value: string | undefined = process.env.NEXT_PUBLIC_LIVEKIT_EMBED_HOST,
): string | null {
  const host = value?.trim().toLowerCase();
  return host && /^[a-z0-9.-]+$/.test(host) ? host : null;
}

/** The URL when it is safe to put in an iframe, else null. */
export function embeddableStreamUrl(
  raw: string | null | undefined,
  liveKitHost: string | null = liveKitEmbedHost(),
): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) {
    const match = /^\/embed\/([^/]+)\/?$/.exec(url.pathname);
    return match && VIDEO_ID.test(match[1]!) ? url.toString() : null;
  }
  if (liveKitHost && host === liveKitHost) return url.toString();
  return null;
}

/** A recording is a link (never an iframe): https only. */
export function safeRecordingUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export const STREAM_OPENS_BEFORE_MS = 30 * 60_000;
export const STREAM_CLOSES_AFTER_MS = 3 * 3_600_000;

export type StreamPhase =
  /** Not a live booking, or not paid: nothing to watch here. */
  | "not-live"
  /** Before the window: the link appears 30 minutes before. */
  | "waiting"
  /** Inside the window (the link should be there). */
  | "open"
  | "ended";

/** Where a booking is relative to the stream window (decision 10: 30 min before to 3 h after the end). */
export function streamPhase(
  booking: Pick<TempleBookingView, "viewingMode" | "status" | "slot">,
  now: Date,
): StreamPhase {
  if (booking.viewingMode !== "live" || booking.status !== "confirmed") return "not-live";
  const t = now.getTime();
  const start = new Date(booking.slot.startsAt).getTime();
  const end = new Date(booking.slot.endsAt).getTime();
  if (t < start - STREAM_OPENS_BEFORE_MS) return "waiting";
  if (t > end + STREAM_CLOSES_AFTER_MS) return "ended";
  return "open";
}

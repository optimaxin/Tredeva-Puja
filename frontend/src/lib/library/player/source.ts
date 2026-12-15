/**
 * Picks what the player loads from a playback answer. `hlsUrl` is always the manifest to play. When the API says the stream
 * is served by Cloudflare Stream (a separate signed token), the URL must be https on a cloudflarestream.com host: the player
 * refuses to hand a token to any other host if the answer is ever wrong or tampered with.
 */
import type { PlaybackAnswer } from "@/lib/library/types";

const STREAM_HOST = /^([a-z0-9-]+\.)+cloudflarestream\.com$/;

export interface PlaybackSource {
  url: string;
  provider: "r2" | "cloudflare-stream";
  /** ISO expiry to schedule a refresh from, or null when the URL does not expire. */
  expiresAt: string | null;
}

export function isTrustedStreamUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && STREAM_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

/** Throws when a Stream answer points anywhere but Cloudflare Stream. Older API answers (no provider) are plain R2. */
export function playbackSource(answer: PlaybackAnswer): PlaybackSource {
  if (answer.provider === "cloudflare-stream") {
    if (!answer.stream?.token || !isTrustedStreamUrl(answer.hlsUrl)) {
      throw new Error("untrusted stream source");
    }
    return {
      url: answer.hlsUrl,
      provider: "cloudflare-stream",
      expiresAt: answer.expiresAt,
    };
  }
  return {
    url: answer.hlsUrl,
    provider: "r2",
    expiresAt: answer.access === "premium" ? answer.expiresAt : null,
  };
}

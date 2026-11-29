import type { Env } from '../../config/env.schema.js';
import { buildPlaybackPath, signPlaybackToken } from './playback-token.js';
import type { VideoRecord } from './repositories/records.js';

export const LIBRARY_CONFIG = Symbol('LIBRARY_CONFIG');

export interface LibraryConfig {
  /** Origin of the Worker / custom domain, no trailing slash; null when the library is not configured. */
  cdnBaseUrl: string | null;
  signingSecret: string | null;
  playbackTtlSeconds: number;
  maxSourceBytes: number;
}

export function libraryConfigFromEnv(env: Env): LibraryConfig {
  return {
    cdnBaseUrl: env.LIBRARY_CDN_BASE_URL ? env.LIBRARY_CDN_BASE_URL.replace(/\/+$/, '') : null,
    signingSecret: env.LIBRARY_SIGNING_SECRET ?? null,
    playbackTtlSeconds: env.LIBRARY_PLAYBACK_TTL_SECONDS,
    maxSourceBytes: env.LIBRARY_MAX_SOURCE_MB * 1024 * 1024,
  };
}

/** True when playback URLs can be built (CDN origin and signing secret). */
export const canPlay = (c: LibraryConfig): boolean =>
  c.cdnBaseUrl !== null && c.signingSecret !== null;

/** Public poster URL: `<cdn>/v/<videoId>/poster-<hash>.<ext>` (the Worker serves posters of any video without a token). */
export function posterUrl(
  c: LibraryConfig,
  v: Pick<VideoRecord, 'id' | 'posterKey'>,
): string | null {
  if (!c.cdnBaseUrl || !v.posterKey) return null;
  const file = v.posterKey.slice(v.posterKey.lastIndexOf('/') + 1);
  return `${c.cdnBaseUrl}/v/${v.id}/${file}`;
}

/** A free video's master playlist: public, no token (the Worker gates it on the `.public` marker). */
export const freeHlsUrl = (c: LibraryConfig, videoId: string): string =>
  `${c.cdnBaseUrl ?? ''}/v/${videoId}/master.m3u8`;

/** A premium (or preview) master playlist: a path-token URL valid for `ttlSeconds`. */
export function signedHlsUrl(
  c: LibraryConfig,
  videoId: string,
  nowMs: number,
  ttlSeconds = c.playbackTtlSeconds,
): { url: string; expiresAt: Date } {
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  const token = signPlaybackToken(c.signingSecret ?? '', videoId, exp);
  return {
    url: `${c.cdnBaseUrl ?? ''}${buildPlaybackPath(videoId, token)}`,
    expiresAt: new Date(exp * 1000),
  };
}

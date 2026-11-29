/**
 * Strict allowlist for the stream and recording links a temple's admin pastes (docs/PHASE7_CONTRACT.md, decision 10).
 *
 * Accepted, nothing else:
 *   https://youtube.com/embed/<id>   https://www.youtube.com/embed/<id>   (also m.youtube.com)
 *   https://youtube.com/live/<id>    https://youtu.be/<id>
 *   https://<configured LiveKit host>/<path>
 * The result is NORMALISED and rebuilt from parsed parts, never echoed: the stream becomes
 * `https://www.youtube.com/embed/<id>` (or `https://<livekit host>/<path>`), with no query string or fragment (so no
 * `autoplay=`, `origin=`, tracking or injected parameters survive). A recording is rebuilt as
 * `https://www.youtube.com/watch?v=<id>` (a link, never an iframe) or the LiveKit path.
 * Everything else is rejected (null): other schemes (`javascript:`, `data:`, `http:`), userinfo (`user@host`), ports other than
 * 443, look-alike or unicode hosts, trailing-dot hosts, odd paths, playlist / channel embeds, control characters.
 */
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const YOUTU_BE = 'youtu.be';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** `embed/videoseries` (playlist) and `embed/live_stream` (channel) are 11 characters long and look like ids. */
const NOT_VIDEO_IDS = new Set(['videoseries', 'live_stream']);
const LIVEKIT_PATH = /^\/[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*){0,5}$/;
const MAX_LENGTH = 300;
// eslint-disable-next-line no-control-regex -- the point is to refuse control characters
const FORBIDDEN_CHARS = /[\s\u0000-\u001f\u007f-\u009f\\]/u;

export type StreamKind = 'stream' | 'recording';

export interface StreamUrlOptions {
  /** Host (not URL) of the configured LiveKit deployment, lower case. Null = LiveKit links are not accepted. */
  liveKitHost: string | null;
}

/** The host of a LiveKit server URL (`wss://lk.example.com` -> `lk.example.com`), or null. */
export function liveKitHostOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

const youTubeId = (id: string | undefined): string | null =>
  id !== undefined && VIDEO_ID.test(id) && !NOT_VIDEO_IDS.has(id) ? id : null;

/** The normalised URL, or null when the input is not allowed. Never throws. */
export function normaliseStreamUrl(
  input: unknown,
  kind: StreamKind,
  opts: StreamUrlOptions,
): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (raw === '' || raw.length > MAX_LENGTH || FORBIDDEN_CHARS.test(raw)) return null;
  // `@` can only be userinfo (or inside a query we drop): refuse it outright, before and after parsing.
  const beforeQuery = raw.split(/[?#]/u)[0] ?? '';
  if (raw.includes('@') || beforeQuery.includes('%')) return null;
  // The parser would silently resolve `/a/../b`: a pasted link with dot segments is not a link we accept.
  if (/\/\.{1,2}(?:\/|$)/u.test(beforeQuery)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  let id: string | null = null;
  if (YOUTUBE_HOSTS.has(host)) {
    const m = /^\/(embed|live)\/([^/]+)\/?$/u.exec(path);
    if (m) id = youTubeId(m[2]);
    else if (kind === 'recording' && path === '/watch') {
      id = youTubeId(url.searchParams.get('v') ?? undefined);
    }
  } else if (host === YOUTU_BE) {
    const m = /^\/([^/]+)\/?$/u.exec(path);
    if (m) id = youTubeId(m[1]);
  } else if (opts.liveKitHost && host === opts.liveKitHost.toLowerCase()) {
    return LIVEKIT_PATH.test(path) ? `https://${host}${path}` : null;
  } else {
    return null;
  }
  if (id === null) return null;
  return kind === 'stream'
    ? `https://www.youtube.com/embed/${id}`
    : `https://www.youtube.com/watch?v=${id}`;
}

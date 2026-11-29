import { parsePlaybackPath, parsePublicPath, tokenExp, verifyPlaybackToken } from './token.js';

/** The slice of the R2 binding this Worker uses (see https://developers.cloudflare.com/r2/api/workers/workers-api-reference/). */
export interface BucketObject {
  size: number;
  httpEtag: string;
  httpMetadata?: { contentType?: string; cacheControl?: string };
  writeHttpMetadata(headers: Headers): void;
}
export interface BucketObjectBody extends BucketObject {
  body: ReadableStream;
}
export type BucketRange = { offset?: number; length?: number } | { suffix: number };
export interface Bucket {
  head(key: string): Promise<BucketObject | null>;
  get(
    key: string,
    options?: { range?: BucketRange; onlyIf?: Headers },
  ): Promise<BucketObjectBody | BucketObject | null>;
}

export interface WorkerEnv {
  LIBRARY_BUCKET: Bucket;
  SIGNING_SECRET: string;
  SIGNING_SECRET_PREVIOUS?: string;
  /** Comma-separated web origins allowed to fetch playlists/segments (hls.js runs on the site's origin). */
  ALLOWED_ORIGINS?: string;
}

/** The Cache API surface used for free segments (Cloudflare's `caches.default`). */
export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface Deps {
  nowSec: () => number;
  cache?: EdgeCache;
  waitUntil?: (p: Promise<unknown>) => void;
}

const CONTENT_TYPES: Record<string, string> = {
  m3u8: 'application/vnd.apple.mpegurl',
  ts: 'video/mp2t',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
const YEAR = 31_536_000;
/** How long an edge-cache copy of a free segment lives (shorter than the browser TTL so unpublish takes effect). */
const EDGE_TTL = 3600;
/** A premium segment may stay in the viewer's own browser for a day at most (and never past the token). */
const SEGMENT_PRIVATE_MAX = 86_400;

const ext = (rest: string) => rest.slice(rest.lastIndexOf('.') + 1).toLowerCase();
const isPlaylist = (rest: string) => ext(rest) === 'm3u8';
const isPoster = (rest: string) => /^poster[-.][A-Za-z0-9._-]*$/.test(rest) && !rest.includes('/');

function corsHeaders(request: Request, env: WorkerEnv): Headers {
  const h = new Headers();
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  h.append('Vary', 'Origin');
  if (origin && allowed.includes(origin)) {
    h.set('Access-Control-Allow-Origin', origin);
    h.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, ETag');
  }
  return h;
}

function deny(status: number, request: Request, env: WorkerEnv): Response {
  const h = corsHeaders(request, env);
  h.set('Cache-Control', 'no-store');
  h.set('Content-Type', 'text/plain; charset=utf-8');
  h.set('X-Content-Type-Options', 'nosniff');
  return new Response(status === 403 ? 'forbidden' : 'not found', { status, headers: h });
}

/** `bytes=a-b`, `bytes=a-`, `bytes=-n`. Anything else (multi-range, junk) is ignored: the full object is served. */
export function parseRange(header: string | null): BucketRange | 'ignore' {
  if (!header) return 'ignore';
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return 'ignore';
  const [, a, b] = m as unknown as [string, string, string];
  if (a === '' && b === '') return 'ignore';
  if (a === '') return { suffix: Number(b) };
  if (b === '') return { offset: Number(a) };
  if (Number(b) < Number(a)) return 'ignore';
  return { offset: Number(a), length: Number(b) - Number(a) + 1 };
}

function hasBody(o: BucketObject | BucketObjectBody): o is BucketObjectBody {
  return 'body' in o && (o as BucketObjectBody).body != null;
}

interface Serve {
  key: string;
  rest: string;
  cacheControl: string;
}

async function serve(
  request: Request,
  env: WorkerEnv,
  { key, rest, cacheControl }: Serve,
): Promise<Response> {
  const headers = corsHeaders(request, env);
  const isHead = request.method === 'HEAD';
  const range = isHead ? 'ignore' : parseRange(request.headers.get('Range'));
  const conditional = request.headers.has('If-None-Match') || request.headers.has('If-Modified-Since');

  if (isHead) {
    const o = await env.LIBRARY_BUCKET.head(key);
    if (!o) return deny(404, request, env);
    applyObjectHeaders(headers, o, rest, cacheControl);
    headers.set('Content-Length', String(o.size));
    return new Response(null, { status: 200, headers });
  }

  let obj: BucketObjectBody | BucketObject | null;
  try {
    obj = await env.LIBRARY_BUCKET.get(key, {
      ...(range !== 'ignore' ? { range } : {}),
      ...(conditional && range === 'ignore' ? { onlyIf: request.headers } : {}),
    });
  } catch {
    // A range the object cannot satisfy (UNVERIFIED: whether R2 throws or clamps for an offset past the end).
    if (range !== 'ignore') {
      const o = await env.LIBRARY_BUCKET.head(key);
      if (!o) return deny(404, request, env);
      headers.set('Content-Range', `bytes */${o.size}`);
      headers.set('Cache-Control', 'no-store');
      return new Response(null, { status: 416, headers });
    }
    return new Response('upstream error', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!obj) return deny(404, request, env);
  applyObjectHeaders(headers, obj, rest, cacheControl);
  if (!hasBody(obj)) {
    // onlyIf precondition failed: the client already has it.
    return new Response(null, { status: 304, headers });
  }

  const size = obj.size; // UNVERIFIED: that `size` is the FULL object size when a range was requested (docs: "size of the object").
  headers.set('Accept-Ranges', 'bytes');
  if (range === 'ignore') {
    headers.set('Content-Length', String(size));
    return new Response(obj.body, { status: 200, headers });
  }
  let start: number;
  let end: number;
  if ('suffix' in range) {
    start = Math.max(0, size - range.suffix);
    end = size - 1;
  } else {
    start = range.offset ?? 0;
    end = range.length !== undefined ? Math.min(size - 1, start + range.length - 1) : size - 1;
  }
  if (start >= size || end < start) {
    await obj.body.cancel().catch(() => undefined);
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(obj.body, { status: 206, headers });
}

function applyObjectHeaders(h: Headers, o: BucketObject, rest: string, cacheControl: string): void {
  o.writeHttpMetadata(h);
  // Our own types and caching win over whatever metadata the object carries.
  h.set('Content-Type', CONTENT_TYPES[ext(rest)] ?? h.get('Content-Type') ?? 'application/octet-stream');
  h.set('Cache-Control', cacheControl);
  h.set('ETag', o.httpEtag);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Accept-Ranges', 'bytes');
  h.set('Cross-Origin-Resource-Policy', 'cross-origin');
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  deps: Deps = { nowSec: () => Math.floor(Date.now() / 1000) },
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    const h = corsHeaders(request, env);
    h.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    h.set('Access-Control-Allow-Headers', 'Range, If-None-Match, If-Modified-Since');
    h.set('Access-Control-Max-Age', '86400');
    return new Response(null, { status: 204, headers: h });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const h = new Headers({ Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' });
    return new Response('method not allowed', { status: 405, headers: h });
  }
  const { pathname } = new URL(request.url);

  // ---- premium: /p/<videoId>/<exp>.<sig>/<rest>
  const signed = parsePlaybackPath(pathname);
  if (signed) {
    const secrets = [env.SIGNING_SECRET, env.SIGNING_SECRET_PREVIOUS].filter(
      (s): s is string => typeof s === 'string' && s.length > 0,
    );
    const nowSec = deps.nowSec();
    const verdict = await verifyPlaybackToken({
      secrets,
      videoId: signed.videoId,
      token: signed.token,
      nowSec,
    });
    // One answer for every failure (bad, expired, malformed): the player refreshes its token on 403.
    if (verdict !== 'ok') return deny(403, request, env);
    const remaining = Math.max(0, tokenExp(signed.token) - nowSec);
    return serve(request, env, {
      key: `library/${signed.videoId}/${signed.rest}`,
      rest: signed.rest,
      // Per-token URL: only the viewer's own browser may keep it, and never past the token's life.
      cacheControl: isPlaylist(signed.rest)
        ? `private, max-age=${Math.min(30, remaining)}`
        : `private, max-age=${Math.min(SEGMENT_PRIVATE_MAX, remaining)}`,
    });
  }

  // ---- public: /v/<videoId>/<rest>  (free videos: gated by the `.public` marker; posters: always)
  const pub = parsePublicPath(pathname);
  if (pub) {
    const poster = isPoster(pub.rest);
    const immutable = !isPlaylist(pub.rest);
    const cacheControl = immutable ? `public, max-age=${YEAR}, immutable` : 'public, max-age=60';
    const cacheable = request.method === 'GET' && immutable && !request.headers.has('Range');
    if (cacheable && deps.cache) {
      // A hit skips R2 AND the marker check; the copy lives EDGE_TTL, which bounds how long an unpublished video lingers.
      const hit = await deps.cache.match(request);
      if (hit) return hit;
    }
    if (!poster) {
      const marker = await env.LIBRARY_BUCKET.head(`library/${pub.videoId}/.public`);
      if (!marker) return deny(404, request, env);
    }
    const res = await serve(request, env, {
      key: `library/${pub.videoId}/${pub.rest}`,
      rest: pub.rest,
      cacheControl,
    });
    if (cacheable && deps.cache && res.status === 200) {
      const copy = new Response(res.clone().body, res);
      copy.headers.set('Cache-Control', `public, max-age=${EDGE_TTL}`);
      const put = deps.cache.put(request, copy);
      if (deps.waitUntil) deps.waitUntil(put);
      else await put;
    }
    return res;
  }
  return deny(404, request, env);
}

/**
 * Content-Security-Policy builder, kept out of next.config.ts so it can be unit tested.
 *
 * Report-only by default. Build with CSP_ENFORCE=true to send the enforcing header instead.
 * 'unsafe-inline' stays in script-src/style-src: Next.js App Router injects inline bootstrap
 * scripts, and removing it needs per-request nonces (dynamic rendering for every page, which
 * defeats static/ISR caching). Revisit with nonces after soft launch; until then the other
 * directives (object-src none, frame-ancestors none, base-uri, form-action, origin allow-lists)
 * carry the protection.
 */
const isDevDefault = process.env.NODE_ENV !== "production";

/** Origin of the backend API, so the CSP allows browser calls to it. */
function apiOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").origin;
  } catch {
    return "";
  }
}

/** The API origin as ws(s):// too (some browsers do not map https to wss in connect-src). */
function socketOrigins(): string[] {
  const origin = apiOrigin();
  if (!origin) return [];
  return [origin.replace(/^http/, "ws")];
}

/** Self-hosted LiveKit (optional build-time NEXT_PUBLIC_LIVEKIT_URL); LiveKit Cloud is allowed above. */
function livekitOrigin(): string | undefined {
  try {
    const v = process.env.NEXT_PUBLIC_LIVEKIT_URL?.trim();
    if (!v) return undefined;
    const url = new URL(v);
    return `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`;
  } catch {
    return undefined;
  }
}

/** Host allowed to embed a LiveKit stream on a temple puja booking (optional, NEXT_PUBLIC_LIVEKIT_EMBED_HOST). */
function liveKitEmbedOrigin(): string | undefined {
  const host = process.env.NEXT_PUBLIC_LIVEKIT_EMBED_HOST?.trim();
  return host && /^[a-zA-Z0-9.-]+$/.test(host) ? `https://${host}` : undefined;
}

/**
 * Origins the library player fetches HLS from: the R2 Worker / custom domain (NEXT_PUBLIC_LIBRARY_CDN_URL) and, when premium
 * playback uses Cloudflare Stream (NEXT_PUBLIC_LIBRARY_STREAM_ENABLED=true), its signed-URL host. Both are build-time opt-ins.
 */
export function libraryStreamOrigins(): string[] {
  const out: string[] = [];
  try {
    const cdn = process.env.NEXT_PUBLIC_LIBRARY_CDN_URL?.trim();
    if (cdn) out.push(new URL(cdn).origin);
  } catch {
    /* an invalid URL adds nothing */
  }
  if (process.env.NEXT_PUBLIC_LIBRARY_STREAM_ENABLED?.trim() === "true") {
    out.push("https://*.cloudflarestream.com");
  }
  return out;
}

/** Origin that serves catalog images (Cloudflare R2 public bucket / custom domain), when configured. */
export function mediaUrl(): URL | undefined {
  try {
    const v = process.env.NEXT_PUBLIC_MEDIA_URL?.trim();
    return v ? new URL(v) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * CSP is report-only for now: it logs violations without blocking anything, so
 * we can tighten it (nonces, no 'unsafe-inline') before enforcing.
 * Set CSP_REPORT_URI at build time to collect reports.
 */
/** Amazon Location Service Maps origin, only when a browser maps key is configured. */
function awsMapsOrigin(): string | undefined {
  if (!process.env.NEXT_PUBLIC_AWS_MAPS_API_KEY?.trim()) return undefined;
  const region = process.env.NEXT_PUBLIC_AWS_MAPS_REGION?.trim() || "us-east-1";
  return /^[a-z]{2}(-[a-z]+)+-\d$/.test(region)
    ? `https://maps.geo.${region}.amazonaws.com`
    : undefined;
}

/** Cloudflare Turnstile (public hiring form), only when a site key is configured. */
function turnstileOrigin(): string | undefined {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()
    ? "https://challenges.cloudflare.com"
    : undefined;
}

export function contentSecurityPolicy(isDev: boolean = isDevDefault): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      ...(isDev ? ["'unsafe-eval'"] : []),
      "https://apis.google.com",
      "https://www.gstatic.com",
      // Firebase phone sign-in loads reCAPTCHA (invisible).
      "https://www.google.com",
      turnstileOrigin(),
    ].filter((v): v is string => Boolean(v)),
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": [
      "'self'",
      "data:",
      "blob:",
      "https://*.googleusercontent.com",
      mediaUrl()?.origin,
      // Address map (MapLibre): OpenFreeMap sprites and tiles.
      "https://tiles.openfreemap.org",
      awsMapsOrigin(),
    ].filter((v): v is string => Boolean(v)),
    // MapLibre runs its tile worker from a same-origin file or a blob.
    "worker-src": ["'self'", "blob:"],
    "font-src": ["'self'", "data:"],
    // hls.js feeds the <video> from a blob (MSE); Safari plays the playlist URL natively.
    "media-src": ["'self'", "blob:", ...libraryStreamOrigins()],
    "connect-src": [
      "'self'",
      ...libraryStreamOrigins(),
      apiOrigin(),
      "https://*.googleapis.com",
      "https://*.firebaseio.com",
      "https://tiles.openfreemap.org",
      awsMapsOrigin(),
      // Phase 6: the realtime socket (wss on the API origin) and LiveKit voice (the server returns the URL).
      ...socketOrigins(),
      "https://*.livekit.cloud",
      "wss://*.livekit.cloud",
      livekitOrigin(),
      ...(isDev ? ["ws:", "http://localhost:*"] : []),
    ].filter((v): v is string => Boolean(v)),
    "frame-src": [
      "'self'",
      "https://*.firebaseapp.com",
      "https://accounts.google.com",
      "https://www.google.com", // reCAPTCHA frame
      // Phase 7: the unlisted live stream embedded on a temple puja booking (YouTube; LiveKit if configured).
      "https://www.youtube.com",
      "https://www.youtube-nocookie.com",
      liveKitEmbedOrigin(),
      turnstileOrigin(),
    ].filter((v): v is string => Boolean(v)),
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
  const reportUri = process.env.CSP_REPORT_URI;
  return reportUri ? `${policy}; report-uri ${reportUri}` : policy;
}


/** Header name for the current mode (CSP_ENFORCE=true enforces, anything else only reports). */
export function cspHeaderName(): string {
  return process.env.CSP_ENFORCE === "true"
    ? "Content-Security-Policy"
    : "Content-Security-Policy-Report-Only";
}

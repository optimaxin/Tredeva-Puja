import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const isDev = process.env.NODE_ENV !== "production";

/** Origin of the backend API, so the CSP allows browser calls to it. */
function apiOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").origin;
  } catch {
    return "";
  }
}

/** Origin that serves catalog images (Cloudflare R2 public bucket / custom domain), when configured. */
function mediaUrl(): URL | undefined {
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

function contentSecurityPolicy(): string {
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
    "connect-src": [
      "'self'",
      apiOrigin(),
      "https://*.googleapis.com",
      "https://*.firebaseio.com",
      "https://tiles.openfreemap.org",
      awsMapsOrigin(),
      ...(isDev ? ["ws:", "http://localhost:*"] : []),
    ].filter((v): v is string => Boolean(v)),
    "frame-src": [
      "'self'",
      "https://*.firebaseapp.com",
      "https://accounts.google.com",
      "https://www.google.com", // reCAPTCHA frame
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

const securityHeaders = [
  { key: "Content-Security-Policy-Report-Only", value: contentSecurityPolicy() },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(self)",
  },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  images: {
    remotePatterns: mediaUrl()
      ? [
          {
            protocol: mediaUrl()!.protocol.replace(":", "") as "http" | "https",
            hostname: mediaUrl()!.hostname,
            ...(mediaUrl()!.port ? { port: mediaUrl()!.port } : {}),
          },
        ]
      : [],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The pandit service worker must always be revalidated so a fix reaches installed apps.
      {
        source: "/sw-pandit.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);

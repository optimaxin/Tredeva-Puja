import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { contentSecurityPolicy, cspHeaderName, mediaUrl } from "./src/lib/security/csp";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const securityHeaders = [
  { key: cspHeaderName(), value: contentSecurityPolicy() },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // Phase 6: voice calls need the microphone and the pandit's tracking needs geolocation, both
    // only for this origin. Camera stays off.
    value: "camera=(), microphone=(self), geolocation=(self), payment=(self)",
  },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  // Optional: build into another folder (e.g. NEXT_DIST_DIR=.next-build) while `next dev` is running.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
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
      // Same for the push worker (Phase 6): it must never be served stale.
      {
        source: "/firebase-messaging-sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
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

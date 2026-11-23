/*
 * Pandit portal service worker: app-shell cache ONLY.
 *
 * It caches immutable, content-hashed build assets (/_next/static/*) so the installed portal
 * starts fast. It deliberately does nothing else:
 *   - it never touches the API (a different origin, and not GET-cacheable here anyway),
 *   - it never caches HTML pages, documents, signed URLs or anything with an Authorization
 *     header: KYC and personal data must not land in a cache,
 *   - every other request falls through to the network untouched.
 * Bump CACHE to drop old entries on the next deploy.
 */
const CACHE = "pandit-shell-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith("/_next/static/")) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok && response.type === "basic") cache.put(request, response.clone());
      return response;
    })(),
  );
});

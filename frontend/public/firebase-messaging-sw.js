/*
 * Web push service worker (FCM). Handles the push event itself instead of loading the Firebase SDK
 * here, so it has no third-party scripts: FCM delivers a standard Web Push whose JSON is
 * `{ notification: { title, body }, data: {...} }`. It shows the notification and, on click,
 * focuses an open tab or opens the link. It never touches the cache or the API.
 *
 * Notification text is rendered by the server (no message body, OTP, phone or street address is
 * ever put in a push; docs/PHASE6_CONTRACT.md decision 8). Registered from lib/push/register.ts
 * with the scope /firebase-cloud-messaging-push-scope, so it controls no page.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function readPayload(event) {
  try {
    return event.data ? event.data.json() : {};
  } catch {
    return {};
  }
}

self.addEventListener("push", (event) => {
  const payload = readPayload(event);
  const note = payload.notification || {};
  const data = payload.data || {};
  const title = note.title || data.title || "Tredeva Puja";
  const options = {
    body: note.body || data.body || "",
    icon: "/icons/pandit-192.png",
    badge: "/icons/pandit-192.png",
    tag: data.tag || data.notificationId || undefined,
    data: { link: data.link || (payload.fcmOptions && payload.fcmOptions.link) || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || "/";
  const target = new URL(link, self.location.origin);
  // Only same-origin links: a push must never send the user to another site.
  const url = target.origin === self.location.origin ? target.href : self.location.origin;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (client.url === url && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    })(),
  );
});

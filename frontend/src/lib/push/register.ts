/**
 * Web push registration (docs/PHASE6_CONTRACT.md decision 8, "Env"). FCM web token -> POST
 * /me/push-tokens. Everything here degrades silently: no VAPID key, no service worker, no Push API,
 * a denied permission or any thrown error just means "no push" (in-app notifications still work).
 * The browser only asks for permission from `enablePush()`, which the UI calls on a click.
 */
import type { NotificationsApi } from "@/lib/api/notifications";
import { getFirebaseConfig } from "@/lib/firebase/config";

export const PUSH_SW_PATH = "/firebase-messaging-sw.js";
const TOKEN_KEY = "tredeva.pushToken";

export type PushState =
  | "unsupported" // no service worker / Push API / Notification API
  | "unconfigured" // NEXT_PUBLIC_FIREBASE_VAPID_KEY (or Firebase) not set
  | "denied"
  | "default" // not asked yet
  | "granted";

export const readVapidKey = (): string =>
  (process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "").trim();

export function pushState(): PushState {
  if (typeof window === "undefined") return "unsupported";
  if (
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  )
    return "unsupported";
  if (!readVapidKey() || !getFirebaseConfig().configured) return "unconfigured";
  return Notification.permission;
}

const store = {
  get: (): string | null => {
    try {
      return window.localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (token: string | null) => {
    try {
      if (token) window.localStorage.setItem(TOKEN_KEY, token);
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage blocked: the token is simply not remembered */
    }
  },
};

/** The FCM token for this browser, or null when push is not possible. Never throws. */
export async function getPushToken(): Promise<string | null> {
  try {
    const result = getFirebaseConfig();
    const vapidKey = readVapidKey();
    if (!result.configured || !vapidKey || pushState() === "unsupported") return null;
    const [{ getApp, getApps, initializeApp }, messagingModule] = await Promise.all([
      import("firebase/app"),
      import("firebase/messaging"),
    ]);
    if (!(await messagingModule.isSupported())) return null;
    const app = getApps().length > 0 ? getApp() : initializeApp(result.config);
    const registration = await navigator.serviceWorker.register(PUSH_SW_PATH, {
      scope: "/firebase-cloud-messaging-push-scope",
    });
    const token = await messagingModule.getToken(messagingModule.getMessaging(app), {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Registers this browser's token with the API when the permission is already granted (no prompt).
 * Returns the token that was registered, or null.
 */
export async function syncPushToken(
  api: Pick<NotificationsApi, "registerPushToken">,
): Promise<string | null> {
  if (pushState() !== "granted") return null;
  const token = await getPushToken();
  if (!token) return null;
  try {
    await api.registerPushToken(token);
    store.set(token);
    return token;
  } catch {
    return null;
  }
}

/** Asks for the permission (call from a click), then registers. Returns the resulting state. */
export async function enablePush(
  api: Pick<NotificationsApi, "registerPushToken">,
): Promise<PushState> {
  const before = pushState();
  if (before === "unsupported" || before === "unconfigured") return before;
  try {
    if (before === "default") await Notification.requestPermission();
  } catch {
    /* some browsers throw instead of resolving "denied" */
  }
  await syncPushToken(api);
  return pushState();
}

/** Sign-out: stop pushes for this browser (best effort, never throws, no network without a stored token). */
export async function unregisterPush(
  api: Pick<NotificationsApi, "removePushToken">,
): Promise<void> {
  const token = typeof window === "undefined" ? null : store.get();
  if (!token) return;
  store.set(null);
  try {
    await api.removePushToken(token);
  } catch {
    /* the server also drops tokens FCM reports invalid */
  }
}

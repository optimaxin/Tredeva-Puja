/**
 * Push registration with expo-notifications. `getDevicePushTokenAsync` returns the native FCM token (Android) or APNs
 * token (iOS). The backend accepts platform "web" only today (docs/PHASE11_CONTRACT.md gap #1), so the POST is rejected
 * until that slice lands; every failure here is swallowed (push is best effort, in-app notifications still work).
 * UNVERIFIED on a device (needs a development build, google-services.json and an APNs key).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { CustomerApi } from "./api";

const TOKEN_KEY = "tredeva.pushToken";

export interface PushPlatform {
  os: "android" | "ios" | "web" | string;
  isDevice: boolean;
}

export interface NotificationsNative {
  getPermissionsAsync(): Promise<{ status: string; canAskAgain?: boolean }>;
  requestPermissionsAsync(): Promise<{ status: string }>;
  getDevicePushTokenAsync(): Promise<{ data: unknown }>;
}

export type PushResult =
  | { kind: "registered"; token: string }
  | { kind: "denied" }
  | { kind: "unsupported" }
  | { kind: "failed" };

/** Pure core, injectable for tests. `ask` = show the OS permission prompt when not yet decided. */
export async function registerForPush(
  deps: {
    native: NotificationsNative;
    platform: PushPlatform;
    api: Pick<CustomerApi["notifications"], "registerPushToken">;
    store: { get(): Promise<string | null>; set(v: string | null): Promise<void> };
  },
  ask: boolean,
): Promise<PushResult> {
  if (!deps.platform.isDevice || (deps.platform.os !== "android" && deps.platform.os !== "ios")) {
    return { kind: "unsupported" };
  }
  try {
    let { status } = await deps.native.getPermissionsAsync();
    if (status !== "granted" && ask) status = (await deps.native.requestPermissionsAsync()).status;
    if (status !== "granted") return { kind: "denied" };
    const raw = (await deps.native.getDevicePushTokenAsync()).data;
    const token = typeof raw === "string" ? raw : null;
    if (!token || token.length < 20) return { kind: "failed" };
    await deps.api.registerPushToken(token, deps.platform.os);
    await deps.store.set(token);
    return { kind: "registered", token };
  } catch {
    return { kind: "failed" };
  }
}

export const tokenStore = {
  get: () => AsyncStorage.getItem(TOKEN_KEY).catch(() => null),
  set: (v: string | null) => (v ? AsyncStorage.setItem(TOKEN_KEY, v) : AsyncStorage.removeItem(TOKEN_KEY)).catch(() => undefined),
};

/** Sign-out: stop pushes for this device (best effort, never throws). */
export async function unregisterPush(
  api: Pick<CustomerApi["notifications"], "removePushToken">,
  store: typeof tokenStore = tokenStore,
): Promise<void> {
  const token = await store.get();
  if (!token) return;
  await store.set(null);
  try {
    await api.removePushToken(token);
  } catch {
    /* the server also drops tokens FCM reports invalid */
  }
}

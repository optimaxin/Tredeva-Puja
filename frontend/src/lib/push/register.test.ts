import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enablePush, pushState, syncPushToken, unregisterPush } from "./register";

const firebaseEnv = {
  NEXT_PUBLIC_FIREBASE_API_KEY: "k",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "d",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "p",
  NEXT_PUBLIC_FIREBASE_APP_ID: "a",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "s",
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "b",
};

function setSupport(permission: NotificationPermission | null) {
  if (permission === null) {
    delete (window as unknown as Record<string, unknown>).Notification;
    return;
  }
  Object.defineProperty(window, "Notification", {
    configurable: true,
    value: Object.assign(vi.fn(), {
      permission,
      requestPermission: vi.fn(async () => "granted"),
    }),
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {} });
  Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });
}

beforeEach(() => {
  for (const [k, v] of Object.entries(firebaseEnv)) vi.stubEnv(k, v);
  window.localStorage.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as unknown as Record<string, unknown>).PushManager;
});

describe("push state", () => {
  it("is unsupported without the Notification API", () => {
    setSupport(null);
    expect(pushState()).toBe("unsupported");
  });

  it("is unconfigured without the VAPID key", () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_VAPID_KEY", "");
    setSupport("default");
    expect(pushState()).toBe("unconfigured");
  });

  it("reflects the browser permission once configured", () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_VAPID_KEY", "vapid");
    setSupport("default");
    expect(pushState()).toBe("default");
    setSupport("denied");
    expect(pushState()).toBe("denied");
    setSupport("granted");
    expect(pushState()).toBe("granted");
  });
});

describe("degrades silently", () => {
  const api = {
    registerPushToken: vi.fn(async () => undefined),
    removePushToken: vi.fn(async () => undefined),
  };
  beforeEach(() => vi.clearAllMocks());

  it("does nothing, and asks for nothing, when push is unsupported", async () => {
    setSupport(null);
    expect(await syncPushToken(api)).toBeNull();
    expect(await enablePush(api)).toBe("unsupported");
    expect(api.registerPushToken).not.toHaveBeenCalled();
  });

  it("does not prompt or register when the VAPID key is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_VAPID_KEY", "");
    setSupport("default");
    expect(await enablePush(api)).toBe("unconfigured");
    expect(window.Notification.requestPermission).not.toHaveBeenCalled();
  });

  it("never registers while the permission is not granted", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_VAPID_KEY", "vapid");
    setSupport("default");
    expect(await syncPushToken(api)).toBeNull();
    expect(api.registerPushToken).not.toHaveBeenCalled();
  });

  it("sign-out removes only a token this browser stored, and never throws", async () => {
    await unregisterPush(api);
    expect(api.removePushToken).not.toHaveBeenCalled();
    window.localStorage.setItem("tredeva.pushToken", "tok-123");
    api.removePushToken.mockRejectedValueOnce(new Error("offline"));
    await expect(unregisterPush(api)).resolves.toBeUndefined();
    expect(api.removePushToken).toHaveBeenCalledWith("tok-123");
    expect(window.localStorage.getItem("tredeva.pushToken")).toBeNull();
  });
});

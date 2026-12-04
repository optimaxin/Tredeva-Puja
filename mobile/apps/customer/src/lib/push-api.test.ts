import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) },
}));

import { createCustomerApi } from "./api";
import { registerForPush, unregisterPush, type NotificationsNative } from "./push";

const TOKEN = "t".repeat(40);
const memStore = () => {
  let v: string | null = null;
  return { get: async () => v, set: async (n: string | null) => void (v = n) };
};
const native = (status = "granted", asked = "granted"): NotificationsNative & { request: ReturnType<typeof vi.fn> } => {
  const request = vi.fn(async () => ({ status: asked }));
  return {
    getPermissionsAsync: async () => ({ status }),
    requestPermissionsAsync: request,
    getDevicePushTokenAsync: async () => ({ data: TOKEN }),
    request,
  };
};

describe("registerForPush", () => {
  it("registers the native token with the platform and remembers it", async () => {
    const api = { registerPushToken: vi.fn(async () => undefined) };
    const store = memStore();
    const r = await registerForPush({ native: native(), platform: { os: "android", isDevice: true }, api, store }, false);
    expect(r).toEqual({ kind: "registered", token: TOKEN });
    expect(api.registerPushToken).toHaveBeenCalledWith(TOKEN, "android");
    expect(await store.get()).toBe(TOKEN);
  });
  it("does not prompt unless asked, and reports denial", async () => {
    const n = native("undetermined", "denied");
    const api = { registerPushToken: vi.fn() };
    expect(await registerForPush({ native: n, platform: { os: "ios", isDevice: true }, api, store: memStore() }, false)).toEqual({ kind: "denied" });
    expect(n.request).not.toHaveBeenCalled();
    expect(await registerForPush({ native: n, platform: { os: "ios", isDevice: true }, api, store: memStore() }, true)).toEqual({ kind: "denied" });
    expect(n.request).toHaveBeenCalledTimes(1);
    expect(api.registerPushToken).not.toHaveBeenCalled();
  });
  it("is unsupported on simulators and web, and never throws when the backend rejects the platform", async () => {
    const api = { registerPushToken: vi.fn(async () => { throw new Error("400 platform"); }) };
    expect(await registerForPush({ native: native(), platform: { os: "ios", isDevice: false }, api, store: memStore() }, true)).toEqual({ kind: "unsupported" });
    expect(await registerForPush({ native: native(), platform: { os: "web", isDevice: true }, api, store: memStore() }, true)).toEqual({ kind: "unsupported" });
    expect(await registerForPush({ native: native(), platform: { os: "android", isDevice: true }, api, store: memStore() }, false)).toEqual({ kind: "failed" });
  });
  it("unregisters the stored token once, best effort", async () => {
    const store = memStore();
    await store.set(TOKEN);
    const api = { removePushToken: vi.fn(async () => { throw new Error("offline"); }) };
    await expect(unregisterPush(api, store as never)).resolves.toBeUndefined();
    expect(api.removePushToken).toHaveBeenCalledWith(TOKEN);
    expect(await store.get()).toBeNull();
    await unregisterPush(api, store as never);
    expect(api.removePushToken).toHaveBeenCalledTimes(1);
  });
});

describe("customer api paths", () => {
  const calls: unknown[][] = [];
  const send = vi.fn(async (...a: unknown[]) => { calls.push(a); return { items: [] }; });
  const api = createCustomerApi(send as never);
  it("sends the Idempotency-Key on create and pay only", async () => {
    await api.bookings.create({ pujaTypeId: "p", mode: "online", scheduledFor: "x", language: "en" }, "key-1");
    await api.bookings.pay("b/1", "key-2");
    await api.bookings.quote({ pujaTypeId: "p", mode: "online", scheduledFor: "x" });
    expect(calls[0]).toEqual(["POST", "/bookings", expect.any(Object), { idempotencyKey: "key-1" }]);
    expect(calls[1]).toEqual(["POST", "/bookings/b%2F1/pay", {}, { idempotencyKey: "key-2" }]);
    expect(calls[2]![3]).toBeUndefined();
  });
  it("builds list, slots and delete-account requests", async () => {
    calls.length = 0;
    await api.bookings.list({ status: "confirmed", limit: 20 });
    await api.bookings.slots({ pujaTypeId: "p", mode: "offline", date: "2026-11-25", addressId: "a" });
    await api.me.deleteAccount();
    await api.notifications.registerPushToken(TOKEN, "ios");
    expect(calls[0]![1]).toBe("/bookings?status=confirmed&limit=20");
    expect(calls[1]![1]).toBe("/bookings/slots?pujaTypeId=p&mode=offline&date=2026-11-25&addressId=a");
    expect(calls[2]).toEqual(["DELETE", "/me", { confirm: "DELETE" }]);
    expect(calls[3]).toEqual(["POST", "/me/push-tokens", { token: TOKEN, platform: "ios" }]);
  });
});

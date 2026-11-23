import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getFirebaseAuth,
  getCurrentIdToken,
  isFirebaseConfigured,
  resetFirebaseWarningForTests,
  warnFirebaseDisabled,
} from "./client";
import {
  FIREBASE_ENV_NAMES,
  getAuthEmulatorUrl,
  getFirebaseConfig,
  type FirebaseEnv,
} from "./config";

const fullEnv: FirebaseEnv = {
  NEXT_PUBLIC_FIREBASE_API_KEY: "key",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "demo.firebaseapp.com",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "demo",
  NEXT_PUBLIC_FIREBASE_APP_ID: "1:123:web:abc",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "123",
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "demo.appspot.com",
};

afterEach(() => {
  vi.unstubAllEnvs();
  resetFirebaseWarningForTests();
});

describe("getFirebaseConfig", () => {
  it("returns a typed config when every var is present", () => {
    const result = getFirebaseConfig(fullEnv);
    expect(result.configured).toBe(true);
    expect(result.config).toEqual({
      apiKey: "key",
      authDomain: "demo.firebaseapp.com",
      projectId: "demo",
      appId: "1:123:web:abc",
      messagingSenderId: "123",
      storageBucket: "demo.appspot.com",
    });
  });

  it("reports every missing var instead of throwing when env is empty", () => {
    const result = getFirebaseConfig({});
    expect(result.configured).toBe(false);
    expect(result.config).toBeNull();
    expect(result.missing).toEqual([...FIREBASE_ENV_NAMES]);
  });

  it("treats blank strings as missing and names only the missing ones", () => {
    const result = getFirebaseConfig({
      ...fullEnv,
      NEXT_PUBLIC_FIREBASE_APP_ID: "  ",
      NEXT_PUBLIC_FIREBASE_API_KEY: undefined,
    });
    expect(result.configured).toBe(false);
    expect(result.missing).toEqual([
      "NEXT_PUBLIC_FIREBASE_API_KEY",
      "NEXT_PUBLIC_FIREBASE_APP_ID",
    ]);
  });
});

describe("firebase client without env (auth disabled)", () => {
  it("isFirebaseConfigured is false and getFirebaseAuth resolves to null without throwing", async () => {
    for (const name of FIREBASE_ENV_NAMES) vi.stubEnv(name, "");
    expect(isFirebaseConfigured()).toBe(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(getFirebaseAuth()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("Firebase auth is disabled");
    warn.mockRestore();
  });

  it("getCurrentIdToken is null when auth is disabled", async () => {
    for (const name of FIREBASE_ENV_NAMES) vi.stubEnv(name, "");
    await expect(getCurrentIdToken()).resolves.toBeNull();
  });

  it("warnFirebaseDisabled warns once in dev, never in production or when configured", () => {
    const log = vi.fn();
    const missing = getFirebaseConfig({});
    expect(warnFirebaseDisabled(missing, log, true)).toBe(true);
    expect(warnFirebaseDisabled(missing, log, true)).toBe(false); // only once
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain("NEXT_PUBLIC_FIREBASE_API_KEY");

    resetFirebaseWarningForTests();
    expect(warnFirebaseDisabled(missing, log, false)).toBe(false); // production: silent
    expect(warnFirebaseDisabled(getFirebaseConfig(fullEnv), log, true)).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("getAuthEmulatorUrl", () => {
  it("returns the origin outside production", () => {
    expect(getAuthEmulatorUrl("http://127.0.0.1:9099/", "development")).toBe(
      "http://127.0.0.1:9099",
    );
    expect(getAuthEmulatorUrl(" http://localhost:9099 ", "test")).toBe(
      "http://localhost:9099",
    );
  });

  it("is always null in production builds", () => {
    expect(getAuthEmulatorUrl("http://127.0.0.1:9099", "production")).toBeNull();
  });

  it("ignores empty, malformed and non-http values", () => {
    expect(getAuthEmulatorUrl(undefined, "development")).toBeNull();
    expect(getAuthEmulatorUrl("  ", "development")).toBeNull();
    expect(getAuthEmulatorUrl("not a url", "development")).toBeNull();
    expect(getAuthEmulatorUrl("javascript:alert(1)", "development")).toBeNull();
    expect(getAuthEmulatorUrl("ftp://localhost:9099", "development")).toBeNull();
  });
});

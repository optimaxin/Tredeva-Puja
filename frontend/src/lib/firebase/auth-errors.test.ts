import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { isUserCancellation, mapAuthError } from "./auth-errors";

describe("mapAuthError", () => {
  it.each([
    ["auth/invalid-phone-number", "invalidPhone"],
    ["auth/invalid-verification-code", "invalidCode"],
    ["auth/code-expired", "codeExpired"],
    ["auth/too-many-requests", "tooManyRequests"],
    ["auth/captcha-check-failed", "captcha"],
    ["auth/network-request-failed", "network"],
    ["auth/popup-blocked", "popupBlocked"],
    ["auth/account-exists-with-different-credential", "accountExists"],
    ["auth/unauthorized-domain", "unauthorizedDomain"],
    ["auth/operation-not-allowed", "providerDisabled"],
    ["auth/invalid-action-code", "linkInvalid"],
    ["auth/expired-action-code", "linkInvalid"],
  ])("%s -> %s", (code, key) => {
    expect(mapAuthError({ code })).toBe(key);
  });

  it("falls back to generic for unknown, missing and non-object errors", () => {
    expect(mapAuthError({ code: "auth/never-heard-of-it" })).toBe("generic");
    expect(mapAuthError(new Error("boom"))).toBe("generic");
    expect(mapAuthError(null)).toBe("generic");
    expect(mapAuthError("auth/invalid-phone-number")).toBe("generic");
  });

  it("every mapped key has a message in en.auth.errors", () => {
    const keys = [
      "invalidPhone",
      "invalidCode",
      "codeExpired",
      "tooManyRequests",
      "captcha",
      "network",
      "popupClosed",
      "popupBlocked",
      "accountExists",
      "unauthorizedDomain",
      "providerDisabled",
      "invalidEmail",
      "linkInvalid",
      "unavailable",
      "generic",
    ];
    for (const key of keys) {
      expect(en.auth.errors, key).toHaveProperty(key);
    }
  });

  it("treats a dismissed popup as a cancellation, not an error", () => {
    expect(isUserCancellation({ code: "auth/popup-closed-by-user" })).toBe(true);
    expect(isUserCancellation({ code: "auth/cancelled-popup-request" })).toBe(true);
    expect(isUserCancellation({ code: "auth/network-request-failed" })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import hi from "../../../messages/hi.json";
import { isUserCancellation, mapAuthError, NOT_SIGNED_IN } from "./auth-errors";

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
      "numberInUse",
      "alreadyLinked",
      "requiresRecentLogin",
      "notSignedIn",
      "phoneGeneric",
      "generic",
    ];
    for (const key of keys) {
      expect(en.auth.errors, key).toHaveProperty(key);
      expect(hi.auth.errors, key).toHaveProperty(key);
    }
  });

  it.each([
    ["auth/credential-already-in-use", "numberInUse"],
    ["auth/provider-already-linked", "alreadyLinked"],
    ["auth/requires-recent-login", "requiresRecentLogin"],
    ["auth/user-token-expired", "requiresRecentLogin"],
  ])("%s -> %s", (code, key) => {
    expect(mapAuthError({ code }, "link")).toBe(key);
    expect(mapAuthError({ code })).toBe(key);
  });

  describe("linking a phone", () => {
    it("reads account-exists-with-different-credential as 'number belongs to another account'", () => {
      const error = { code: "auth/account-exists-with-different-credential" };
      expect(mapAuthError(error, "link")).toBe("numberInUse");
      // Sign-in keeps its email wording.
      expect(mapAuthError(error)).toBe("accountExists");
      expect(en.auth.errors.numberInUse).toMatch(/another account/i);
    });

    it("keeps the phone-code errors and uses a phone-specific fallback", () => {
      expect(mapAuthError({ code: "auth/invalid-verification-code" }, "link")).toBe(
        "invalidCode",
      );
      expect(mapAuthError({ code: "auth/code-expired" }, "link")).toBe("codeExpired");
      expect(mapAuthError({ code: "auth/too-many-requests" }, "link")).toBe(
        "tooManyRequests",
      );
      expect(mapAuthError({ code: "auth/invalid-phone-number" }, "link")).toBe(
        "invalidPhone",
      );
      expect(mapAuthError({ code: "auth/whatever" }, "link")).toBe("phoneGeneric");
      expect(mapAuthError({ code: "auth/whatever" })).toBe("generic");
    });

    it("maps the not-signed-in error", () => {
      expect(mapAuthError(new Error(NOT_SIGNED_IN), "link")).toBe("notSignedIn");
    });
  });

  it("treats a dismissed popup as a cancellation, not an error", () => {
    expect(isUserCancellation({ code: "auth/popup-closed-by-user" })).toBe(true);
    expect(isUserCancellation({ code: "auth/cancelled-popup-request" })).toBe(true);
    expect(isUserCancellation({ code: "auth/network-request-failed" })).toBe(false);
  });
});

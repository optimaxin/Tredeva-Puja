import { describe, expect, it } from "vitest";
import { ApiError } from "@tredeva/shared";
import { EMAIL_PATTERN, apiErrorKey, mapAuthError } from "./errors";

describe("errors", () => {
  it("maps Firebase codes to auth.errors keys", () => {
    expect(mapAuthError({ code: "auth/invalid-credential" })).toBe("invalidCredentials");
    expect(mapAuthError({ code: "auth/network-request-failed" })).toBe("network");
    expect(mapAuthError({ code: "auth/too-many-requests" })).toBe("tooManyRequests");
    expect(mapAuthError({ code: "auth/requires-recent-login" })).toBe("requiresRecentLogin");
    expect(mapAuthError(new Error("boom"))).toBe("generic");
  });
  it("maps API errors to identityErrors keys", () => {
    const e = new ApiError({ status: 409, code: "TEMPLE_SUSPENDED", message: "x" });
    expect(apiErrorKey(e)).toBe("identityErrors.TEMPLE_SUSPENDED");
    expect(apiErrorKey(new ApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }))).toBe("identityErrors.NETWORK_ERROR");
    expect(apiErrorKey(new Error("x"))).toBe("identityErrors.UNKNOWN");
  });
  it("checks emails like the web form", () => {
    expect(EMAIL_PATTERN.test("a@b.co")).toBe(true);
    expect(EMAIL_PATTERN.test("a b@c.d")).toBe(false);
    expect(EMAIL_PATTERN.test("nope")).toBe(false);
  });
});

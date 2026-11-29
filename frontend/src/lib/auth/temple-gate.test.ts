import { describe, expect, it } from "vitest";
import { decideGate, hasRequiredRole, type GateInput } from "./route-gate";
import {
  DEFAULT_AFTER_SIGN_IN,
  TEMPLE_SIGN_IN_PATH,
  safeNextPath,
  templeSignInHref,
} from "./safe-redirect";

describe("the temple gate requirement", () => {
  it("accepts temple_admin only: customers, pandits and admins do not get in", () => {
    expect(hasRequiredRole("temple", ["customer", "temple_admin"])).toBe(true);
    for (const role of ["customer", "pandit", "admin", "super_admin", "staff"] as const) {
      expect(hasRequiredRole("temple", [role]), role).toBe(false);
    }
    expect(hasRequiredRole("temple", [])).toBe(false);
  });
  it("and portal roles do not leak the other way: temple_admin is not admin or pandit", () => {
    expect(hasRequiredRole("admin", ["temple_admin"])).toBe(false);
    expect(hasRequiredRole("pandit", ["temple_admin"])).toBe(false);
    expect(hasRequiredRole("staff-area", ["temple_admin"], [])).toBe(false);
  });
  it("decides forbidden for a signed-in customer and allow for temple_admin", () => {
    const base: GateInput = {
      requirement: "temple",
      authEnabled: true,
      authLoading: false,
      hasUser: true,
      sessionStatus: "authenticated",
      roles: ["customer"],
    };
    expect(decideGate(base)).toBe("forbidden");
    expect(decideGate({ ...base, roles: ["temple_admin"] })).toBe("allow");
    expect(decideGate({ ...base, hasUser: false })).toBe("sign-in");
  });
});

describe("the temple sign-in path", () => {
  it("is never a valid next destination (it would loop)", () => {
    expect(safeNextPath(TEMPLE_SIGN_IN_PATH)).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath("/hi/temple-portal/sign-in?next=/x", "/temple-portal")).toBe(
      "/temple-portal",
    );
  });
  it("other portal pages are fine", () => {
    expect(safeNextPath("/temple-portal/chadawa")).toBe("/temple-portal/chadawa");
    expect(safeNextPath("/en/temple-portal/slots?x=1")).toBe("/temple-portal/slots?x=1");
  });
  it("builds a login URL carrying an encoded, validated next", () => {
    expect(templeSignInHref("/temple-portal/slots")).toBe(
      "/temple-portal/sign-in?next=%2Ftemple-portal%2Fslots",
    );
    expect(templeSignInHref()).toBe(TEMPLE_SIGN_IN_PATH);
    expect(templeSignInHref("https://evil.test")).toBe(TEMPLE_SIGN_IN_PATH);
    expect(templeSignInHref("/temple-portal/sign-in")).toBe(TEMPLE_SIGN_IN_PATH);
  });
});

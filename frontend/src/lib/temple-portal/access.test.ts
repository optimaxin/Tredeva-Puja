import { describe, expect, it } from "vitest";
import {
  TEMPLE_CHANGE_PASSWORD_PATH,
  isChangePasswordPath,
  templePasswordRedirect,
} from "./access";

describe("templePasswordRedirect", () => {
  it("sends a temple user with a temporary password to the change page from anywhere in the portal", () => {
    for (const path of [
      "/temple-portal",
      "/temple-portal/chadawa",
      "/temple-portal/slots/abc",
      "/temple-portal/account",
    ]) {
      expect(templePasswordRedirect(true, path), path).toBe(TEMPLE_CHANGE_PASSWORD_PATH);
    }
  });
  it("stays on the change page once there (with or without a locale prefix)", () => {
    expect(templePasswordRedirect(true, TEMPLE_CHANGE_PASSWORD_PATH)).toBeNull();
    expect(templePasswordRedirect(true, `/hi${TEMPLE_CHANGE_PASSWORD_PATH}`)).toBeNull();
  });
  it("never redirects once the password was changed, or when the flag is unknown", () => {
    expect(templePasswordRedirect(false, "/temple-portal")).toBeNull();
    expect(templePasswordRedirect(undefined, "/temple-portal")).toBeNull();
  });
  it("isChangePasswordPath", () => {
    expect(isChangePasswordPath("/en/temple-portal/change-password")).toBe(true);
    expect(isChangePasswordPath("/temple-portal/change-password-x")).toBe(false);
  });
});

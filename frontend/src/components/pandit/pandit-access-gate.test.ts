import { describe, expect, it } from "vitest";
import { CHANGE_PASSWORD_PATH, passwordRedirect } from "./pandit-access-gate";

describe("passwordRedirect", () => {
  it("sends a signed-in pandit with a temporary password to the change page from anywhere in the portal", () => {
    for (const path of [
      "/pandit",
      "/pandit/training",
      "/pandit/bank",
      "/pandit/availability",
    ]) {
      expect(passwordRedirect(true, path), path).toBe(CHANGE_PASSWORD_PATH);
    }
  });

  it("stays on the change page once there", () => {
    expect(passwordRedirect(true, CHANGE_PASSWORD_PATH)).toBeNull();
  });

  it("never redirects once the password was changed, or when the flag is unknown", () => {
    expect(passwordRedirect(false, "/pandit")).toBeNull();
    expect(passwordRedirect(undefined, "/pandit")).toBeNull();
    expect(passwordRedirect(false, CHANGE_PASSWORD_PATH)).toBeNull();
  });
});

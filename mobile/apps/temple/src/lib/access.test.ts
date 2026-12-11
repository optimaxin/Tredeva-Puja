import { describe, expect, it } from "vitest";
import { GATE_PAGES, gateTarget } from "./access";

describe("gateTarget", () => {
  it("waits while the session loads", () => {
    expect(gateTarget("loading", null)).toBe("loading");
  });
  it("sends signed-out users to sign-in", () => {
    expect(gateTarget("anonymous", null)).toBe("sign-in");
  });
  it("refuses accounts that are not temple accounts", () => {
    expect(gateTarget("forbidden", null)).toBe("not-temple");
    expect(gateTarget("error", null)).toBe("not-temple");
  });
  it("forces the password change before the app", () => {
    expect(gateTarget("authenticated", { mustChangePassword: true })).toBe("change-password");
    expect(gateTarget("authenticated", { mustChangePassword: false })).toBe("app");
  });
  it("lists the pages a ready session is moved off", () => {
    expect(GATE_PAGES).toContain("sign-in");
    expect(GATE_PAGES).toContain("change-password");
    expect(GATE_PAGES).not.toContain("(tabs)");
  });
});

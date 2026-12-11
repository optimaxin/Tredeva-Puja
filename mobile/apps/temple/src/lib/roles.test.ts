import { describe, expect, it } from "vitest";
import { capabilitiesFor, isPortalRole } from "./roles";

describe("capabilitiesFor", () => {
  it("a viewer reads everything but cannot export or decide", () => {
    expect(capabilitiesFor("viewer", "active")).toEqual({
      canRead: true,
      canExport: false,
      canDecide: false,
      canWriteNow: false,
      blockedReason: "viewer",
    });
  });
  it("managers and owners decide and export on an active temple", () => {
    for (const role of ["manager", "owner"] as const) {
      expect(capabilitiesFor(role, "active")).toEqual({
        canRead: true,
        canExport: true,
        canDecide: true,
        canWriteNow: true,
        blockedReason: null,
      });
    }
  });
  it("a suspended temple stays readable but refuses every write, for every role", () => {
    const manager = capabilitiesFor("manager", "suspended");
    expect(manager.canWriteNow).toBe(false);
    expect(manager.canDecide).toBe(true);
    expect(manager.blockedReason).toBe("suspended");
    expect(capabilitiesFor("viewer", "suspended").blockedReason).toBe("viewer");
    expect(capabilitiesFor("viewer", "suspended").canRead).toBe(true);
  });
  it("isPortalRole accepts only the three roles", () => {
    expect(isPortalRole("owner")).toBe(true);
    expect(isPortalRole("admin")).toBe(false);
    expect(isPortalRole(undefined)).toBe(false);
  });
});

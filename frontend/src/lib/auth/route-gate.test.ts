import { describe, expect, it } from "vitest";
import type { Role } from "@/lib/api/identity";
import { decideGate, hasRequiredRole, type GateInput } from "./route-gate";

const base: GateInput = {
  requirement: "signed-in",
  authEnabled: true,
  authLoading: false,
  hasUser: true,
  sessionStatus: "authenticated",
  roles: ["customer"],
};
const decide = (over: Partial<GateInput>) => decideGate({ ...base, ...over });

describe("hasRequiredRole", () => {
  it("signed-in needs no particular role", () => {
    expect(hasRequiredRole("signed-in", [])).toBe(true);
  });
  it("admin accepts admin and super_admin only", () => {
    expect(hasRequiredRole("admin", ["admin"])).toBe(true);
    expect(hasRequiredRole("admin", ["super_admin"])).toBe(true);
    for (const r of ["customer", "pandit", "temple_admin"] as Role[]) {
      expect(hasRequiredRole("admin", [r])).toBe(false);
    }
  });
  it("pandit accepts pandit only", () => {
    expect(hasRequiredRole("pandit", ["customer", "pandit"])).toBe(true);
    expect(hasRequiredRole("pandit", ["admin", "super_admin"])).toBe(false);
  });
});

describe("staff-area", () => {
  it("admin and super_admin always get in", () => {
    expect(hasRequiredRole("staff-area", ["admin"])).toBe(true);
    expect(hasRequiredRole("staff-area", ["customer", "super_admin"])).toBe(true);
  });
  it("staff get in only with at least one feature", () => {
    expect(hasRequiredRole("staff-area", ["staff"], ["users.view"])).toBe(true);
    expect(hasRequiredRole("staff-area", ["staff"], [])).toBe(false);
    expect(hasRequiredRole("staff-area", ["staff"])).toBe(false);
  });
  it("features without the staff role do not count", () => {
    expect(hasRequiredRole("staff-area", ["customer"], ["users.view"])).toBe(false);
  });
  it("the admin requirement still rejects staff", () => {
    expect(hasRequiredRole("admin", ["staff"], ["users.view"])).toBe(false);
  });
  it("decideGate allows or forbids by the same rule", () => {
    expect(
      decideGate({
        ...base,
        requirement: "staff-area",
        roles: ["staff"],
        permissions: ["users.view"],
      }),
    ).toBe("allow");
    expect(decideGate({ ...base, requirement: "staff-area", roles: ["staff"] })).toBe(
      "forbidden",
    );
  });
});

describe("decideGate", () => {
  it("waits while Firebase resolves the initial auth state", () => {
    expect(decide({ authLoading: true, hasUser: false })).toBe("loading");
  });

  it("sends signed-out visitors to sign-in", () => {
    expect(decide({ hasUser: false, sessionStatus: "anonymous", roles: [] })).toBe(
      "sign-in",
    );
  });

  it("sends everyone to sign-in when auth is disabled (the page explains why)", () => {
    expect(
      decide({ authEnabled: false, hasUser: false, sessionStatus: "anonymous" }),
    ).toBe("sign-in");
    // Even a stale loading flag cannot trap the visitor.
    expect(decide({ authEnabled: false, authLoading: true, hasUser: false })).toBe(
      "sign-in",
    );
  });

  it("waits for the API session after sign-in, and surfaces its failure", () => {
    expect(decide({ sessionStatus: "loading" })).toBe("loading");
    expect(decide({ sessionStatus: "error" })).toBe("error");
  });

  it("allows any signed-in user into customer pages", () => {
    expect(decide({})).toBe("allow");
  });

  it("shows 403 to signed-in users without the role", () => {
    expect(decide({ requirement: "admin", roles: ["customer"] })).toBe("forbidden");
    expect(decide({ requirement: "pandit", roles: ["customer", "admin"] })).toBe(
      "forbidden",
    );
  });

  it("allows users with the role", () => {
    expect(decide({ requirement: "admin", roles: ["customer", "super_admin"] })).toBe(
      "allow",
    );
    expect(decide({ requirement: "pandit", roles: ["customer", "pandit"] })).toBe(
      "allow",
    );
  });

  it("stays quiet while signing out so the app can navigate home", () => {
    expect(decide({ signingOut: true, hasUser: false, sessionStatus: "anonymous" })).toBe(
      "loading",
    );
  });

  it("never allows when the session is not authenticated", () => {
    expect(decide({ sessionStatus: "anonymous" })).toBe("sign-in");
  });
});

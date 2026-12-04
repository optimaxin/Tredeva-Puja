import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import hi from "../../messages/hi.json";
import { PANDIT_ACTIONS } from "@/lib/pandit/transitions";
import {
  ACTION_PERMISSION,
  canPerformAction,
  effectivePermissions,
  hasPermission,
  isFullAccess,
  isPermission,
  isValidPermissionSet,
  lockedPermissions,
  normalizePermissions,
  PERMISSION_GROUPS,
  PERMISSIONS,
  permissionMessageKey,
  requiredPermissionsFromDetails,
  sortPermissions,
  togglePermission,
} from "./permissions";

describe("catalogue", () => {
  it("matches the contract's permissions (eight staff features, four hiring ones, catalog.manage, the Phase 5 three, the Phase 6 two and the Phase 7 three and the Phase 8 two)", () => {
    expect([...PERMISSIONS]).toEqual([
      "pandits.view",
      "pandits.documents",
      "pandits.review",
      "pandits.approve",
      "pandits.manage",
      "training.manage",
      "policies.manage",
      "users.view",
      "hiring.view",
      "hiring.documents",
      "hiring.review",
      "hiring.accounts",
      "catalog.manage",
      "bookings.manage",
      "bookings.refund",
      "pricing.manage",
      "dispatch.manage",
      "trust.review",
      "temples.manage",
      "temples.settlement",
      "chadawa.manage",
      "library.manage",
      "subscriptions.manage",
      "reviews.manage",
      "payouts.manage",
      "rewards.manage",
      "samagri.manage",
    ]);
  });

  it("groups cover every permission exactly once", () => {
    const grouped = PERMISSION_GROUPS.flatMap((g) => [...g.permissions]);
    expect([...grouped].sort()).toEqual([...PERMISSIONS].sort());
  });

  it("has an English and Hindi label + description for every permission and group", () => {
    for (const messages of [en, hi]) {
      for (const p of PERMISSIONS) {
        const item = (
          messages.permissions.items as Record<
            string,
            { label: string; description: string }
          >
        )[permissionMessageKey(p)];
        expect(item?.label, p).toBeTruthy();
        expect(item?.description, p).toBeTruthy();
      }
      for (const g of PERMISSION_GROUPS) {
        expect(
          (messages.permissions.groups as Record<string, string>)[g.key],
        ).toBeTruthy();
      }
    }
  });

  it("message keys carry no dots", () => {
    for (const p of PERMISSIONS) expect(permissionMessageKey(p)).not.toContain(".");
  });

  it("isPermission only accepts known strings", () => {
    expect(isPermission("users.view")).toBe(true);
    expect(isPermission("users.edit")).toBe(false);
    expect(isPermission(3)).toBe(false);
  });
});

describe("effective permissions", () => {
  it("admin and super_admin hold everything, even if the API sent none", () => {
    expect(effectivePermissions(["admin"], [])).toEqual([...PERMISSIONS]);
    expect(effectivePermissions(["customer", "super_admin"], undefined)).toEqual([
      ...PERMISSIONS,
    ]);
    expect(isFullAccess(["staff"])).toBe(false);
  });

  it("staff hold exactly what was ticked, in canonical order", () => {
    expect(
      effectivePermissions(["staff"], ["users.view", "pandits.view", "bogus" as never]),
    ).toEqual(["pandits.view", "users.view"]);
  });

  it("customers hold nothing", () => {
    expect(effectivePermissions(["customer"], [])).toEqual([]);
  });
});

describe("hasPermission", () => {
  it("is all-of, and an empty requirement passes", () => {
    expect(hasPermission(["pandits.view"], "pandits.view")).toBe(true);
    expect(hasPermission(["pandits.view"], ["pandits.view", "pandits.review"])).toBe(
      false,
    );
    expect(hasPermission([], [])).toBe(true);
  });
});

describe("dependency rule: hiring.* needs hiring.view", () => {
  it("normalize adds hiring.view and keeps pandits and hiring families apart", () => {
    expect(normalizePermissions(["hiring.review"])).toEqual([
      "hiring.view",
      "hiring.review",
    ]);
    expect(normalizePermissions(["hiring.accounts", "pandits.review"])).toEqual([
      "pandits.view",
      "pandits.review",
      "hiring.view",
      "hiring.accounts",
    ]);
  });

  it("ticking and unticking follows the right family", () => {
    expect(togglePermission([], "hiring.accounts", true)).toEqual([
      "hiring.view",
      "hiring.accounts",
    ]);
    expect(
      togglePermission(
        ["pandits.view", "hiring.view", "hiring.review", "pandits.review"],
        "hiring.view",
        false,
      ),
    ).toEqual(["pandits.view", "pandits.review"]);
  });

  it("locks each view while its family has something ticked", () => {
    expect(lockedPermissions(["hiring.view", "hiring.documents"])).toEqual([
      "hiring.view",
    ]);
    expect(lockedPermissions(["hiring.view", "pandits.view"])).toEqual([]);
    expect(isValidPermissionSet(["pandits.view", "hiring.review"])).toBe(false);
    expect(isValidPermissionSet(["hiring.view", "hiring.review"])).toBe(true);
  });
});

describe("dependency rule: every other pandits.* needs pandits.view", () => {
  it("normalize adds pandits.view and sorts", () => {
    expect(normalizePermissions(["users.view", "pandits.review"])).toEqual([
      "pandits.view",
      "pandits.review",
      "users.view",
    ]);
    expect(normalizePermissions(["users.view", "users.view", "nope"])).toEqual([
      "users.view",
    ]);
  });

  it("ticking a pandit feature also ticks pandits.view", () => {
    expect(togglePermission([], "pandits.approve", true)).toEqual([
      "pandits.view",
      "pandits.approve",
    ]);
  });

  it("unticking pandits.view unticks the other pandit features but not unrelated ones", () => {
    expect(
      togglePermission(
        ["pandits.view", "pandits.review", "pandits.manage", "training.manage"],
        "pandits.view",
        false,
      ),
    ).toEqual(["training.manage"]);
  });

  it("unticking another pandit feature leaves pandits.view", () => {
    expect(
      togglePermission(["pandits.view", "pandits.review"], "pandits.review", false),
    ).toEqual(["pandits.view"]);
  });

  it("pandits.view is locked while another pandit feature is on", () => {
    expect(lockedPermissions(["pandits.view", "pandits.documents"])).toEqual([
      "pandits.view",
    ]);
    expect(lockedPermissions(["pandits.view"])).toEqual([]);
    expect(lockedPermissions(["users.view"])).toEqual([]);
  });

  it("validates sets the way the API does", () => {
    expect(isValidPermissionSet([])).toBe(true);
    expect(isValidPermissionSet(["pandits.view", "pandits.approve"])).toBe(true);
    expect(isValidPermissionSet(["pandits.approve"])).toBe(false);
    expect(isValidPermissionSet(["users.view", "training.manage"])).toBe(true);
  });

  it("sortPermissions drops unknown strings", () => {
    expect(sortPermissions(["users.view", "x", "pandits.view"])).toEqual([
      "pandits.view",
      "users.view",
    ]);
  });
});

describe("transition permissions", () => {
  it("every action maps to a permission, as the contract says", () => {
    for (const action of PANDIT_ACTIONS) expect(ACTION_PERMISSION[action]).toBeTruthy();
    expect(ACTION_PERMISSION.approve).toBe("pandits.approve");
    expect(ACTION_PERMISSION.reinstate).toBe("pandits.approve");
    expect(ACTION_PERMISSION.suspend).toBe("pandits.manage");
    expect(ACTION_PERMISSION.deactivate).toBe("pandits.manage");
    for (const a of [
      "request_changes",
      "schedule_interview",
      "pass_interview",
      "reject",
      "reopen",
    ] as const) {
      expect(ACTION_PERMISSION[a]).toBe("pandits.review");
    }
  });

  it("canPerformAction checks the held set", () => {
    expect(canPerformAction(["pandits.review"], "reject")).toBe(true);
    expect(canPerformAction(["pandits.review"], "approve")).toBe(false);
  });
});

describe("requiredPermissionsFromDetails", () => {
  it("reads details.required, keeping known permissions only", () => {
    expect(
      requiredPermissionsFromDetails({
        required: ["pandits.approve", "nope", "pandits.view"],
      }),
    ).toEqual(["pandits.view", "pandits.approve"]);
  });
  it("tolerates anything else", () => {
    expect(requiredPermissionsFromDetails(undefined)).toEqual([]);
    expect(requiredPermissionsFromDetails("x")).toEqual([]);
    expect(requiredPermissionsFromDetails({ required: "pandits.view" })).toEqual([]);
  });
});

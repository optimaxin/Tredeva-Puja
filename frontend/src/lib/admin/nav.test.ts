import { describe, expect, it } from "vitest";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import type { Role } from "@/lib/api/identity";
import { ADMIN_NAV, navItemForPath, visibleNavItems } from "./nav";

const keys = (roles: Role[], permissions: Permission[]) =>
  visibleNavItems({ roles, permissions }).map((i) => i.key);

describe("visibleNavItems", () => {
  it("admins see every section", () => {
    expect(keys(["admin"], [...PERMISSIONS])).toEqual([
      "dashboard",
      "hiring",
      "pandits",
      "catalog",
      "bookings",
      "refunds",
      "pricing",
      "dispatch",
      "trust",
      "temples",
      "templeBookings",
      "templeRequests",
      "chadawa",
      "settlements",
      "library",
      "subscriptions",
      "reviews",
      "reviewCalls",
      "payouts",
      "rewards",
      "samagri",
      "liveSessions",
      "training",
      "policies",
      "users",
      "staff",
    ]);
    expect(keys(["super_admin"], [...PERMISSIONS])).toContain("staff");
  });

  it("library, subscriptions and live sessions follow their own permissions", () => {
    expect(keys(["staff"], ["library.manage"])).toEqual(["dashboard", "library"]);
    expect(keys(["staff"], ["subscriptions.manage"])).toEqual([
      "dashboard",
      "subscriptions",
    ]);
    expect(keys(["staff"], ["library.manage"])).not.toContain("subscriptions");
    expect(navItemForPath("/admin/library/abc")?.key).toBe("library");
    expect(navItemForPath("/admin/subscriptions/abc")?.key).toBe("subscriptions");
    expect(navItemForPath("/admin/live-sessions/abc")?.key).toBe("liveSessions");
  });

  it("reviews, payouts, rewards and samagri follow their own permissions", () => {
    expect(keys(["staff"], ["reviews.manage"])).toEqual([
      "dashboard",
      "reviews",
      "reviewCalls",
    ]);
    expect(keys(["staff"], ["payouts.manage"])).toEqual(["dashboard", "payouts"]);
    expect(keys(["staff"], ["rewards.manage"])).toEqual(["dashboard", "rewards"]);
    expect(keys(["staff"], ["samagri.manage"])).toEqual(["dashboard", "samagri"]);
    expect(keys(["staff"], ["trust.review"])).not.toContain("payouts");
    expect(navItemForPath("/admin/review-calls")?.key).toBe("reviewCalls");
    expect(navItemForPath("/admin/reviews")?.key).toBe("reviews");
    expect(navItemForPath("/admin/payouts")?.key).toBe("payouts");
  });

  it("staff see the dashboard plus only the sections they were given", () => {
    expect(keys(["staff"], ["pandits.view"])).toEqual(["dashboard", "pandits"]);
    expect(keys(["staff"], ["training.manage", "users.view"])).toEqual([
      "dashboard",
      "training",
      "users",
    ]);
  });

  it("a write permission alone does not open the pandit section", () => {
    expect(keys(["staff"], ["pandits.review"])).toEqual(["dashboard"]);
  });

  it("dispatch and trust each need their own permission", () => {
    expect(keys(["staff"], ["dispatch.manage"])).toEqual(["dashboard", "dispatch"]);
    expect(keys(["staff"], ["trust.review"])).toEqual(["dashboard", "trust"]);
    expect(keys(["staff"], ["bookings.manage"])).not.toContain("dispatch");
    expect(navItemForPath("/admin/dispatch")?.key).toBe("dispatch");
    expect(navItemForPath("/admin/trust")?.key).toBe("trust");
  });

  it("bookings, refunds and pricing each need their own permission", () => {
    expect(keys(["staff"], ["bookings.manage"])).toEqual([
      "dashboard",
      "bookings",
      "liveSessions",
    ]);
    expect(keys(["staff"], ["bookings.refund"])).toEqual(["dashboard", "refunds"]);
    expect(keys(["staff"], ["pricing.manage"])).toEqual(["dashboard", "pricing"]);
    expect(keys(["staff"], ["catalog.manage"])).toEqual(["dashboard", "catalog"]);
  });

  it("temples, chadawa and settlements each need their own permission", () => {
    expect(keys(["staff"], ["temples.manage"])).toEqual([
      "dashboard",
      "temples",
      "templeBookings",
      "templeRequests",
    ]);
    expect(navItemForPath("/admin/temple-requests/r1")?.key).toBe("templeRequests");
    expect(keys(["staff"], ["chadawa.manage"])).not.toContain("templeRequests");
    expect(keys(["staff"], ["chadawa.manage"])).toEqual(["dashboard", "chadawa"]);
    expect(keys(["staff"], ["temples.settlement"])).toEqual(["dashboard", "settlements"]);
    expect(keys(["staff"], ["temples.manage"])).not.toContain("chadawa");
    expect(navItemForPath("/admin/temples/abc/offerings")?.key).toBe("temples");
    expect(navItemForPath("/admin/temple-bookings")?.key).toBe("templeBookings");
    expect(navItemForPath("/admin/temple-bookings/b1")?.key).toBe("templeBookings");
    expect(keys(["staff"], ["chadawa.manage"])).not.toContain("templeBookings");
    expect(navItemForPath("/admin/chadawa/config")?.key).toBe("chadawa");
    expect(navItemForPath("/admin/settlements")?.key).toBe("settlements");
  });

  it("hiring and pandit accounts are separate sections", () => {
    expect(keys(["staff"], ["hiring.view"])).toEqual(["dashboard", "hiring"]);
    expect(keys(["staff"], ["pandits.view"])).toEqual(["dashboard", "pandits"]);
    expect(keys(["staff"], ["hiring.accounts"])).toEqual(["dashboard"]);
  });

  it("catalog.manage opens the catalog section on its own", () => {
    expect(keys(["staff"], ["catalog.manage"])).toEqual(["dashboard", "catalog"]);
    expect(navItemForPath("/admin/catalog")?.key).toBe("catalog");
  });

  it("staff never see the Staff and access page, whatever they hold", () => {
    expect(keys(["staff"], [...PERMISSIONS])).not.toContain("staff");
  });

  it("is never empty: the dashboard is always there", () => {
    expect(keys(["staff"], [])).toEqual(["dashboard"]);
  });
});

describe("navItemForPath", () => {
  it("finds the owning section, including nested paths", () => {
    expect(navItemForPath("/admin/pandits")?.key).toBe("pandits");
    expect(navItemForPath("/admin/pandits/abc")?.key).toBe("pandits");
    expect(navItemForPath("/admin/staff")?.key).toBe("staff");
    expect(navItemForPath("/admin/hiring/abc")?.key).toBe("hiring");
    expect(navItemForPath("/admin")).toBeUndefined();
    expect(navItemForPath("/admin/pandits-other")).toBeUndefined();
  });

  it("every non-dashboard section is gated by something", () => {
    for (const item of ADMIN_NAV.filter((i) => i.key !== "dashboard")) {
      expect(Boolean(item.permission) || item.adminOnly === true).toBe(true);
    }
  });
});

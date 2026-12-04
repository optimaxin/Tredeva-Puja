import type { Role } from "@/lib/api/identity";
import { hasPermission, isFullAccess, type Permission } from "@/lib/permissions";

export type AdminNavKey =
  | "dashboard"
  | "hiring"
  | "pandits"
  | "catalog"
  | "bookings"
  | "refunds"
  | "pricing"
  | "dispatch"
  | "trust"
  | "temples"
  | "templeBookings"
  | "templeRequests"
  | "chadawa"
  | "settlements"
  | "library"
  | "subscriptions"
  | "reviews"
  | "reviewCalls"
  | "payouts"
  | "rewards"
  | "samagri"
  | "liveSessions"
  | "training"
  | "policies"
  | "users"
  | "staff";

export interface AdminNavItem {
  href: string;
  key: AdminNavKey;
  /** Match only this exact path (the dashboard). */
  exact: boolean;
  /** Needed permission(s). */
  permission?: Permission;
  /** Only admin and super_admin (not delegable). */
  adminOnly?: boolean;
}

/** Every section of the admin area, in display order. */
export const ADMIN_NAV: readonly AdminNavItem[] = [
  { href: "/admin", key: "dashboard", exact: true },
  { href: "/admin/hiring", key: "hiring", exact: false, permission: "hiring.view" },
  { href: "/admin/pandits", key: "pandits", exact: false, permission: "pandits.view" },
  { href: "/admin/catalog", key: "catalog", exact: false, permission: "catalog.manage" },
  {
    href: "/admin/bookings",
    key: "bookings",
    exact: false,
    permission: "bookings.manage",
  },
  { href: "/admin/refunds", key: "refunds", exact: false, permission: "bookings.refund" },
  { href: "/admin/pricing", key: "pricing", exact: false, permission: "pricing.manage" },
  {
    href: "/admin/dispatch",
    key: "dispatch",
    exact: false,
    permission: "dispatch.manage",
  },
  { href: "/admin/trust", key: "trust", exact: false, permission: "trust.review" },
  { href: "/admin/temples", key: "temples", exact: false, permission: "temples.manage" },
  {
    href: "/admin/temple-bookings",
    key: "templeBookings",
    exact: false,
    permission: "temples.manage",
  },
  {
    href: "/admin/temple-requests",
    key: "templeRequests",
    exact: false,
    permission: "temples.manage",
  },
  { href: "/admin/chadawa", key: "chadawa", exact: false, permission: "chadawa.manage" },
  {
    href: "/admin/settlements",
    key: "settlements",
    exact: false,
    permission: "temples.settlement",
  },
  { href: "/admin/library", key: "library", exact: false, permission: "library.manage" },
  {
    href: "/admin/subscriptions",
    key: "subscriptions",
    exact: false,
    permission: "subscriptions.manage",
  },
  { href: "/admin/reviews", key: "reviews", exact: false, permission: "reviews.manage" },
  {
    href: "/admin/review-calls",
    key: "reviewCalls",
    exact: false,
    permission: "reviews.manage",
  },
  { href: "/admin/payouts", key: "payouts", exact: false, permission: "payouts.manage" },
  { href: "/admin/rewards", key: "rewards", exact: false, permission: "rewards.manage" },
  { href: "/admin/samagri", key: "samagri", exact: false, permission: "samagri.manage" },
  {
    href: "/admin/live-sessions",
    key: "liveSessions",
    exact: false,
    permission: "bookings.manage",
  },
  {
    href: "/admin/training",
    key: "training",
    exact: false,
    permission: "training.manage",
  },
  {
    href: "/admin/policies",
    key: "policies",
    exact: false,
    permission: "policies.manage",
  },
  { href: "/admin/users", key: "users", exact: false, permission: "users.view" },
  { href: "/admin/staff", key: "staff", exact: false, adminOnly: true },
];

export interface AccessContext {
  roles: readonly Role[];
  permissions: readonly Permission[];
}

export function canAccessItem(item: AdminNavItem, access: AccessContext): boolean {
  if (item.adminOnly) return isFullAccess(access.roles);
  if (item.permission) return hasPermission(access.permissions, item.permission);
  return true;
}

/** The sidebar: only sections the signed-in user may open. */
export function visibleNavItems(access: AccessContext): AdminNavItem[] {
  return ADMIN_NAV.filter((item) => canAccessItem(item, access));
}

/** The nav item (if any) whose section owns a path. */
export function navItemForPath(pathname: string): AdminNavItem | undefined {
  return ADMIN_NAV.filter((i) => !i.exact).find(
    (i) => pathname === i.href || pathname.startsWith(`${i.href}/`),
  );
}

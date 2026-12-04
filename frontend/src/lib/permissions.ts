/**
 * Staff feature permissions (docs/PHASE3_CONTRACT.md, "Permission catalogue"). Mirrors
 * backend/src/modules/staff/permissions.ts. UX only: it decides what the admin shell shows;
 * the API checks the real permission on every request.
 *
 * Labels and plain-language descriptions live in the message files (`permissions.*`), keyed by
 * the permission string, so this module stays free of copy.
 */
import type { Role } from "@/lib/api/identity";
import type { PanditAction } from "@/lib/pandit/transitions";

export const PERMISSIONS = [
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
  // Phase 7: temples (docs/PHASE7_CONTRACT.md decision 14)
  "temples.manage",
  "temples.settlement",
  "chadawa.manage",
  // Phase 8: recorded library and subscriptions (docs/PHASE8_CONTRACT.md)
  "library.manage",
  "subscriptions.manage",
  // Phase 9: reviews, payouts, rewards, samagri (docs/PHASE9_CONTRACT.md)
  "reviews.manage",
  "payouts.manage",
  "rewards.manage",
  "samagri.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const isPermission = (value: unknown): value is Permission =>
  typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);

export const PERMISSION_GROUPS = [
  {
    key: "pandits",
    permissions: [
      "pandits.view",
      "pandits.documents",
      "pandits.review",
      "pandits.approve",
      "pandits.manage",
    ],
  },
  {
    key: "hiring",
    permissions: ["hiring.view", "hiring.documents", "hiring.review", "hiring.accounts"],
  },
  { key: "catalog", permissions: ["catalog.manage"] },
  { key: "bookings", permissions: ["bookings.manage", "bookings.refund"] },
  { key: "pricing", permissions: ["pricing.manage"] },
  { key: "dispatch", permissions: ["dispatch.manage"] },
  { key: "trust", permissions: ["trust.review"] },
  {
    key: "temples",
    permissions: ["temples.manage", "temples.settlement", "chadawa.manage"],
  },
  { key: "library", permissions: ["library.manage", "subscriptions.manage"] },
  {
    key: "operations",
    permissions: ["reviews.manage", "payouts.manage", "rewards.manage", "samagri.manage"],
  },
  { key: "content", permissions: ["training.manage", "policies.manage"] },
  { key: "people", permissions: ["users.view"] },
] as const satisfies readonly { key: string; permissions: readonly Permission[] }[];
export type PermissionGroupKey = (typeof PERMISSION_GROUPS)[number]["key"];

/** The permission every other `pandits.*` permission depends on. */
export const PANDITS_VIEW: Permission = "pandits.view";
/** The permission every other `hiring.*` permission depends on. */
export const HIRING_VIEW: Permission = "hiring.view";
const isPanditsWrite = (p: Permission) => p.startsWith("pandits.") && p !== PANDITS_VIEW;
const isHiringWrite = (p: Permission) => p.startsWith("hiring.") && p !== HIRING_VIEW;

/** The "view" permission a permission depends on, or null when it stands alone. */
export function dependencyOf(permission: Permission): Permission | null {
  if (isPanditsWrite(permission)) return PANDITS_VIEW;
  if (isHiringWrite(permission)) return HIRING_VIEW;
  return null;
}

/** Roles that implicitly hold every permission. */
export const FULL_ACCESS_ROLES: readonly Role[] = ["admin", "super_admin"];

export const isFullAccess = (roles: readonly Role[]): boolean =>
  roles.some((r) => FULL_ACCESS_ROLES.includes(r));

/**
 * What the signed-in user can do, as far as the UI is concerned. The API already sends every
 * permission for admin and super_admin; this keeps the UI correct even if it ever did not.
 */
export function effectivePermissions(
  roles: readonly Role[],
  permissions: readonly Permission[] | undefined,
): Permission[] {
  if (isFullAccess(roles)) return [...PERMISSIONS];
  return PERMISSIONS.filter((p) => permissions?.includes(p));
}

/** All-of check. An empty `needed` is always satisfied. */
export function hasPermission(
  held: readonly Permission[],
  needed: Permission | readonly Permission[],
): boolean {
  const list = typeof needed === "string" ? [needed] : needed;
  return list.every((p) => held.includes(p));
}

/** Canonical order, no duplicates, no unknown strings. */
export function sortPermissions(selected: Iterable<string>): Permission[] {
  const set = new Set(selected);
  return PERMISSIONS.filter((p) => set.has(p));
}

/**
 * Repairs a permission set to satisfy the dependency rules: any other `pandits.*` permission
 * needs `pandits.view`, any other `hiring.*` permission needs `hiring.view`. Returns the
 * canonical, sorted set.
 */
export function normalizePermissions(selected: Iterable<string>): Permission[] {
  const sorted = sortPermissions(selected);
  const needed = sorted.flatMap((p) => {
    const dep = dependencyOf(p);
    return dep && !sorted.includes(dep) ? [dep] : [];
  });
  return needed.length > 0 ? sortPermissions([...sorted, ...needed]) : sorted;
}

/** True when the set already satisfies the dependency rules (what the API accepts). */
export function isValidPermissionSet(selected: readonly Permission[]): boolean {
  return selected.every((p) => {
    const dep = dependencyOf(p);
    return dep === null || selected.includes(dep);
  });
}

/**
 * One checkbox change in the staff form. Ticking a `pandits.*` (or `hiring.*`) permission also
 * ticks its `view`; unticking a `view` unticks the rest of its family.
 */
export function togglePermission(
  selected: readonly Permission[],
  permission: Permission,
  on: boolean,
): Permission[] {
  const next = new Set<Permission>(selected);
  if (on) {
    next.add(permission);
  } else {
    next.delete(permission);
    for (const p of PERMISSIONS) if (dependencyOf(p) === permission) next.delete(p);
  }
  return normalizePermissions(next);
}

/** Permissions that cannot be unticked right now because another ticked one needs them. */
export function lockedPermissions(selected: readonly Permission[]): Permission[] {
  return sortPermissions(
    selected.flatMap((p) => {
      const dep = dependencyOf(p);
      return dep ? [dep] : [];
    }),
  );
}

/** The permission each pandit transition needs (contract: transitions by action). */
export const ACTION_PERMISSION: Record<PanditAction, Permission> = {
  request_changes: "pandits.review",
  schedule_interview: "pandits.review",
  pass_interview: "pandits.review",
  reject: "pandits.review",
  reopen: "pandits.review",
  approve: "pandits.approve",
  reinstate: "pandits.approve",
  suspend: "pandits.manage",
  deactivate: "pandits.manage",
};

export const canPerformAction = (
  held: readonly Permission[],
  action: PanditAction,
): boolean => held.includes(ACTION_PERMISSION[action]);

/** `details.required` of a 403 FORBIDDEN, narrowed to known permissions. */
export function requiredPermissionsFromDetails(details: unknown): Permission[] {
  if (!details || typeof details !== "object") return [];
  const required = (details as { required?: unknown }).required;
  return Array.isArray(required) ? sortPermissions(required.filter(isPermission)) : [];
}

/** Message keys cannot contain dots (next-intl path separator): `pandits.view` -> `pandits_view`. */
export const permissionMessageKey = (permission: Permission): string =>
  permission.replace(".", "_");

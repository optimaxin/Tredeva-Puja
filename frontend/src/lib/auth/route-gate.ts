import type { Role } from "@/lib/api/identity";
import { isFullAccess, type Permission } from "@/lib/permissions";

/**
 * Client-side route gating. This is UX only (it decides what to render or where to send the
 * user); the API re-reads roles from the database and is the only enforcement.
 */
export type GateRequirement = "signed-in" | "admin" | "staff-area" | "pandit" | "temple";

export type SessionStatus = "loading" | "anonymous" | "authenticated" | "error";

export type GateDecision = "loading" | "sign-in" | "error" | "forbidden" | "allow";

const REQUIRED_ROLES: Record<GateRequirement, readonly Role[] | null> = {
  "signed-in": null,
  admin: ["admin", "super_admin"],
  "staff-area": null, // handled in hasRequiredRole
  pandit: ["pandit"],
  temple: ["temple_admin"],
};

export function hasRequiredRole(
  requirement: GateRequirement,
  roles: readonly Role[],
  permissions: readonly Permission[] = [],
): boolean {
  // The admin area is open to admin, super_admin, and staff with at least one feature.
  if (requirement === "staff-area") {
    return isFullAccess(roles) || (roles.includes("staff") && permissions.length > 0);
  }
  const required = REQUIRED_ROLES[requirement];
  return required === null || required.some((role) => roles.includes(role));
}

export interface GateInput {
  requirement: GateRequirement;
  /** False when Firebase is not configured: nobody can sign in, so gated pages send users to /sign-in. */
  authEnabled: boolean;
  authLoading: boolean;
  /** True when a Firebase user exists. */
  hasUser: boolean;
  sessionStatus: SessionStatus;
  roles: readonly Role[];
  /** Feature permissions (used by "staff-area"). */
  permissions?: readonly Permission[];
  /** Sign-out is in progress: stay quiet while the app navigates away. */
  signingOut?: boolean;
}

export function decideGate({
  requirement,
  authEnabled,
  authLoading,
  hasUser,
  sessionStatus,
  roles,
  permissions = [],
  signingOut = false,
}: GateInput): GateDecision {
  if (signingOut) return "loading";
  if (authEnabled && authLoading) return "loading";
  if (!authEnabled || !hasUser) return "sign-in";
  if (sessionStatus === "loading") return "loading";
  if (sessionStatus === "error") return "error";
  if (sessionStatus === "anonymous") return "sign-in";
  return hasRequiredRole(requirement, roles, permissions) ? "allow" : "forbidden";
}

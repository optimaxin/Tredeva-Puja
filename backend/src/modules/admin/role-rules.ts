import type { Role } from '../../db/schema/enums.js';

/** Roles only a super_admin may grant or revoke. */
export const SUPER_ADMIN_ONLY_ROLES: readonly Role[] = ['admin', 'super_admin'];
/** Roles an admin (or super_admin) may grant or revoke. */
export const ADMIN_MANAGED_ROLES: readonly Role[] = ['pandit', 'temple_admin'];

export type RoleChange = 'grant' | 'revoke';

export type RoleDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * Privilege rules for PUT/DELETE /admin/users/:id/roles/:role:
 * - admin / super_admin: super_admin only.
 * - pandit / temple_admin: admin or super_admin.
 * - staff: never through this endpoint; staff and their permissions are managed together under
 *   /admin/staff (so a staff role can never exist without its audited permission set).
 * - customer: everyone has it; granting is a no-op, removing is never allowed.
 * - nobody may remove their own super_admin (prevents locking the platform out).
 */
export function decideRoleChange(
  actor: { id: string; roles: readonly Role[] },
  targetUserId: string,
  role: Role,
  change: RoleChange,
): RoleDecision {
  if (role === 'customer') {
    return change === 'revoke'
      ? { allowed: false, reason: 'The customer role cannot be removed' }
      : { allowed: true };
  }
  if (role === 'staff') {
    return {
      allowed: false,
      reason: 'Staff access is managed from the staff page (/admin/staff), not as a plain role',
    };
  }
  if (SUPER_ADMIN_ONLY_ROLES.includes(role)) {
    if (!actor.roles.includes('super_admin')) {
      return { allowed: false, reason: `Only a super admin can ${change} the ${role} role` };
    }
  } else if (
    ADMIN_MANAGED_ROLES.includes(role) &&
    !actor.roles.includes('admin') &&
    !actor.roles.includes('super_admin')
  ) {
    return { allowed: false, reason: `Only an admin can ${change} the ${role} role` };
  }
  if (change === 'revoke' && role === 'super_admin' && actor.id === targetUserId) {
    return { allowed: false, reason: 'You cannot remove your own super_admin role' };
  }
  return { allowed: true };
}

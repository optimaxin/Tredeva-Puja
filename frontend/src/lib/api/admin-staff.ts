/**
 * Staff and access API (Phase 3 addendum), mirrors docs/PHASE3_CONTRACT.md.
 * `/admin/staff*` is admin / super_admin only; `/admin/permissions` works for any staff or admin.
 */
import type { Permission } from "@/lib/permissions";
import { createSender, enc, query, type ApiOptions } from "./send";

export interface StaffMember {
  userId: string;
  displayName: string | null;
  /** Masked. */
  email: string | null;
  permissions: Permission[];
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export function createAdminStaffApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: (params: { cursor?: string | null; limit?: number } = {}) =>
      send<Page<StaffMember>>(
        "GET",
        `/admin/staff${query({ cursor: params.cursor, limit: params.limit })}`,
      ),
    /** 404 USER_NOT_FOUND, 409 ALREADY_STAFF, 409 ALREADY_ADMIN. */
    create: (input: { email: string; permissions: Permission[] }) =>
      send<StaffMember>("POST", "/admin/staff", {
        json: { email: input.email.trim(), permissions: input.permissions },
      }),
    /** Replaces the whole set (may be empty). 404 STAFF_NOT_FOUND. */
    setPermissions: (userId: string, permissions: Permission[]) =>
      send<StaffMember>("PUT", `/admin/staff/${enc(userId)}/permissions`, {
        json: { permissions },
      }),
    /** Removes the staff role and every permission. */
    remove: (userId: string) => send<void>("DELETE", `/admin/staff/${enc(userId)}`),
    /** The caller's own permissions (same as Me.permissions). */
    myPermissions: async () =>
      (await send<{ permissions: Permission[] }>("GET", "/admin/permissions"))
        .permissions,
  };
}

export type AdminStaffApi = ReturnType<typeof createAdminStaffApi>;

export const adminStaffApi: AdminStaffApi = createAdminStaffApi();

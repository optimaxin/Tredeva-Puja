/** Admin user list (Phase 2 endpoint; Phase 3 addendum: needs `users.view`). Masked PII only. */
import type { Role } from "./identity";
import { createSender, query, type ApiOptions } from "./send";

export interface AdminUserRow {
  id: string;
  displayName: string | null;
  /** Masked. */
  email: string | null;
  /** Masked. */
  phone: string | null;
  locale: "en" | "hi";
  roles: Role[];
  createdAt: string;
}

export function createAdminUsersApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: (params: { role?: Role; cursor?: string | null; limit?: number } = {}) =>
      send<{ items: AdminUserRow[]; nextCursor: string | null }>(
        "GET",
        `/admin/users${query({
          role: params.role,
          cursor: params.cursor,
          limit: params.limit,
        })}`,
      ),
  };
}

export type AdminUsersApi = ReturnType<typeof createAdminUsersApi>;

export const adminUsersApi: AdminUsersApi = createAdminUsersApi();

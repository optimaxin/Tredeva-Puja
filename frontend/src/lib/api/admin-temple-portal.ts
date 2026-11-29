/**
 * Admin side of the temple portal (docs/TEMPLE_PORTAL_CONTRACT.md "Admin"): portal credentials per
 * temple and the change-request inbox. Permission `temples.manage`; the API enforces, responses are
 * `no-store`. The temporary password is returned by `issue` and `resetPassword` only, once.
 */
import { createSender, enc, query, type ApiOptions } from "./send";
import type {
  AdminChangeRequest,
  AdminPortalUser,
  IssuePortalUserInput,
  IssuedPortalUser,
  Page,
  PortalRole,
  RequestStatus,
  ResetPortalUser,
} from "@/lib/temple-portal/types";

export function createAdminTemplePortalApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const users = (templeId: string) => `/admin/temples/${enc(templeId)}/portal-users`;
  return {
    users: {
      list: (templeId: string) =>
        send<AdminPortalUser[] | { items: AdminPortalUser[] }>("GET", users(templeId)),
      issue: (templeId: string, input: IssuePortalUserInput) =>
        send<IssuedPortalUser>("POST", users(templeId), { json: input }),
      resetPassword: (templeId: string, userId: string) =>
        send<ResetPortalUser>(
          "POST",
          `${users(templeId)}/${enc(userId)}/reset-password`,
          {
            json: {},
          },
        ),
      disable: (templeId: string, userId: string) =>
        send<AdminPortalUser | void>(
          "POST",
          `${users(templeId)}/${enc(userId)}/disable`,
          {
            json: {},
          },
        ),
      enable: (templeId: string, userId: string) =>
        send<AdminPortalUser | void>("POST", `${users(templeId)}/${enc(userId)}/enable`, {
          json: {},
        }),
      update: (
        templeId: string,
        userId: string,
        patch: { portalRole?: PortalRole; displayName?: string },
      ) =>
        send<AdminPortalUser | void>("PATCH", `${users(templeId)}/${enc(userId)}`, {
          json: patch,
        }),
    },
    requests: {
      list: (
        params: {
          status?: RequestStatus | "";
          templeId?: string;
          cursor?: string | null;
        } = {},
      ) =>
        send<Page<AdminChangeRequest> | { items: AdminChangeRequest[] }>(
          "GET",
          `/admin/temple-change-requests${query({ ...params })}`,
        ),
      get: (id: string) =>
        send<AdminChangeRequest>("GET", `/admin/temple-change-requests/${enc(id)}`),
      approve: (id: string, note?: string) =>
        send<AdminChangeRequest>(
          "POST",
          `/admin/temple-change-requests/${enc(id)}/approve`,
          {
            json: note ? { note } : {},
          },
        ),
      reject: (id: string, note: string) =>
        send<AdminChangeRequest>(
          "POST",
          `/admin/temple-change-requests/${enc(id)}/reject`,
          {
            json: { note },
          },
        ),
    },
  };
}

export type AdminTemplePortalApi = ReturnType<typeof createAdminTemplePortalApi>;
export const adminTemplePortalApi: AdminTemplePortalApi = createAdminTemplePortalApi();

/** Normalises the list answers that may be a bare array or `{ items }` (ASSUMED either). */
export function itemsOf<T>(value: T[] | { items: T[] }): T[] {
  return Array.isArray(value) ? value : value.items;
}

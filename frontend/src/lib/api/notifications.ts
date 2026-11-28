/**
 * Notifications and web-push tokens (Phase 6, docs/PHASE6_CONTRACT.md "Me"). `title` and `body`
 * are rendered by the server in the user's locale.
 */
import { createSender, enc, query, type ApiOptions } from "./send";

export interface AppNotification {
  id: string;
  template: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  priority: "urgent" | "normal" | "low";
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  items: AppNotification[];
  nextCursor: string | null;
  /** Unread count across all pages. */
  unread: number;
}

export function createNotificationsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: (params: { cursor?: string | null; limit?: number } = {}) =>
      send<NotificationPage>(
        "GET",
        `/me/notifications${query({ cursor: params.cursor, limit: params.limit })}`,
      ),
    markRead: (id: string) =>
      send<void>("POST", `/me/notifications/${enc(id)}/read`, { json: {} }),
    markAllRead: () => send<void>("POST", "/me/notifications/read-all", { json: {} }),
    /** Upsert: safe to call on every sign-in. */
    registerPushToken: (token: string) =>
      send<void>("POST", "/me/push-tokens", { json: { token, platform: "web" } }),
    removePushToken: (token: string) =>
      send<void>("DELETE", "/me/push-tokens", { json: { token } }),
  };
}

export type NotificationsApi = ReturnType<typeof createNotificationsApi>;

export const notificationsApi: NotificationsApi = createNotificationsApi();

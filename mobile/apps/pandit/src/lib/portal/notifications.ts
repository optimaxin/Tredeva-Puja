import type { AppNotification } from "../../api";

/**
 * Where a notification leads inside the app (port of notificationHref in frontend/src/lib/notifications.ts, mapped
 * to this app's routes). Returns null for notifications that have no screen here.
 */
export function notificationRoute(n: Pick<AppNotification, "template" | "data">): { pathname: string; params?: Record<string, string> } | null {
  const bookingId = typeof n.data.bookingId === "string" ? n.data.bookingId : null;
  if (n.template === "offer_new") return { pathname: "/(tabs)/jobs" };
  if (n.template === "trust_flag_high" || n.template === "dispatch_manual_needed") return null; // admin-only
  if (!bookingId) return null;
  // Same rule as the web with asPandit = true (this app only ever signs in pandits).
  const forPandit =
    n.data.audience === "pandit" ||
    ((n.template === "chat_message" || n.template === "call_incoming") && n.data.fromRole === "customer") ||
    (n.data.audience === undefined && n.data.fromRole === undefined);
  if (!forPandit) return null; // customer-facing: no screen in this app
  return { pathname: "/job/[bookingId]", params: { bookingId } };
}

/** Ids of the unread items, for "mark all read" bookkeeping. */
export const unreadCount = (items: readonly Pick<AppNotification, "readAt">[]): number => items.filter((n) => n.readAt === null).length;

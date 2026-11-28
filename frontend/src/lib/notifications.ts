import type { AppNotification } from "@/lib/api/notifications";

/** Where a notification leads, from its template and data (templates: backend `notifications/templates.ts`). */
export function notificationHref(
  n: Pick<AppNotification, "template" | "data">,
  asPandit: boolean,
): string | null {
  const bookingId = typeof n.data.bookingId === "string" ? n.data.bookingId : null;
  if (n.template === "trust_flag_high") return "/admin/trust";
  if (n.template === "dispatch_manual_needed") return "/admin/dispatch";
  if (n.template === "offer_new") return "/pandit/jobs";
  if (!bookingId) return null;
  const forPandit =
    n.data.audience === "pandit" ||
    ((n.template === "chat_message" || n.template === "call_incoming") &&
      n.data.fromRole === "customer") ||
    (asPandit && n.data.audience === undefined && n.data.fromRole === undefined);
  return forPandit ? `/pandit/jobs/${bookingId}` : `/account/bookings/${bookingId}`;
}

/** Other tabs/components announce a change (read, read-all) so the header bell recounts. */
export const NOTIFICATIONS_CHANGED = "tredeva:notifications-changed";
export const announceNotificationsChanged = () => {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
};

import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { notificationRoute } from "../lib/portal/notifications";

/** Tapping a push opens the screen it is about (job for booking/chat/call pushes, jobs tab for offers; else Notifications). */
export function PushRouter() {
  const router = useRouter();
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;
      const template = typeof data.template === "string" ? data.template : "";
      const route = notificationRoute({ template, data });
      router.push((route ?? { pathname: "/notifications" }) as never);
    });
    return () => sub.remove();
  }, [router]);
  return null;
}

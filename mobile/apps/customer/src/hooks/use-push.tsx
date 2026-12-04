import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { useApi } from "./use-customer";
import { registerForPush, tokenStore, unregisterPush, type NotificationsNative, type PushResult } from "../lib/push";
import { routeForNotificationData } from "../lib/deep-link";

// Show banners while the app is open (the in-app notification list also updates over the socket).
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

const native = Notifications as unknown as NotificationsNative;

export function useEnablePush() {
  const api = useApi();
  return (ask: boolean): Promise<PushResult> =>
    registerForPush({ native, platform: { os: Platform.OS, isDevice: Device.isDevice }, api: api.notifications, store: tokenStore }, ask);
}

/**
 * Mounted once at the root: registers the device token (without prompting) after sign-in, drops it at sign-out, and
 * routes a tapped notification to its booking (cold start included).
 */
export function NotificationBridge() {
  const { status } = useAuth();
  const api = useApi();
  const router = useRouter();
  const enable = useEnablePush();
  const wasAuthed = useRef(false);

  useEffect(() => {
    if (status === "authenticated") {
      wasAuthed.current = true;
      void enable(false);
    } else if (status === "anonymous" && wasAuthed.current) {
      wasAuthed.current = false;
      void unregisterPush(api.notifications);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    const open = (data: Record<string, unknown> | undefined) => {
      const route = routeForNotificationData(data);
      if (route) router.push(route as never);
    };
    const sub = Notifications.addNotificationResponseReceivedListener((r) =>
      open(r.notification.request.content.data as Record<string, unknown> | undefined),
    );
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) open(r.notification.request.content.data as Record<string, unknown> | undefined);
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

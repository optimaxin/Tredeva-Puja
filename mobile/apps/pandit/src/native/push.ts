import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PanditApi } from "../api";

export const OFFER_CHANNEL = "job-offers";
export const DEFAULT_CHANNEL = "default";
const TOKEN_KEY = "pandit.pushToken.v1";

/** Shows notifications while the app is open too: an offer must never be silent. */
export function configureNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function ensureChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  // Max importance + the bundled bell + a long vibration: this channel is the "a job is waiting" alarm.
  await Notifications.setNotificationChannelAsync(OFFER_CHANNEL, {
    name: "Job offers / पूजा प्रस्ताव",
    importance: Notifications.AndroidImportance.MAX,
    sound: "offer.wav",
    vibrationPattern: [0, 600, 300, 600, 300, 600],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: false,
    enableLights: true,
    lightColor: "#c9a84c",
  });
  await Notifications.setNotificationChannelAsync(DEFAULT_CHANNEL, {
    name: "General / सामान्य",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

export type PushStatus = "on" | "denied" | "unsupported-device" | "backend-rejected" | "error";

/**
 * Asks permission, fetches the native device token (FCM on Android, APNs on iOS) and registers it with the API.
 * The API only accepts platform "web" today (docs/PHASE11_CONTRACT.md gap 1): until that is fixed the call is refused
 * with 400 and the status is "backend-rejected" — offers still arrive in-app by polling while the app is open.
 */
export async function registerForPush(api: PanditApi): Promise<PushStatus> {
  try {
    if (!Device.isDevice) return "unsupported-device";
    await ensureChannels();
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return "denied";
    const { data } = await Notifications.getDevicePushTokenAsync();
    const token = typeof data === "string" ? data : JSON.stringify(data);
    try {
      await api.registerPush(token, Platform.OS);
    } catch {
      return "backend-rejected";
    }
    await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => undefined);
    return "on";
  } catch {
    return "error";
  }
}

/** On sign-out: stop pushes for this device to the previous account. */
export async function unregisterPush(api: PanditApi): Promise<void> {
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (!token) return;
  try {
    await api.unregisterPush(token);
  } catch {
    /* best effort: FCM drops dead tokens server side */
  }
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => undefined);
}

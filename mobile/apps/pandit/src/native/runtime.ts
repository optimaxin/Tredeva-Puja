import AsyncStorage from "@react-native-async-storage/async-storage";
import { createBackgroundSender } from "@tredeva/app-kit";
import { createTrackingStore } from "../lib/tracking/store";
import { panditApi } from "../api";

/** One persistent store for the whole JS runtime (foreground + the background task share it, with a mutex). */
export const trackingStore = createTrackingStore(AsyncStorage);

let senderSingleton: ReturnType<typeof createBackgroundSender> | null = null;
/** Sender for code with no React tree. Locale is irrelevant for these calls (no user-facing text comes back). */
export const backgroundApi = () => panditApi((senderSingleton ??= createBackgroundSender("pandit")));

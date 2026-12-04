import NetInfo from "@react-native-community/netinfo";
import * as Battery from "expo-battery";
import * as Location from "expo-location";
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { panditApi } from "../api";
import { shouldShareLocation } from "../lib/tracking/policy";
import { flushActions } from "../native/outbox-runtime";
import { flushPings } from "../native/flush-pings";
import { registerForPush } from "../native/push";
import { refreshTrackingPolicy, startTracking } from "../native/tracking";
import { useStrings } from "../strings";

/**
 * Invisible: keeps the offline queues draining and the location task alive while signed in.
 *  - registers for push once
 *  - on reconnect / app resume: sends queued job steps, then queued pings
 *  - on resume: restores location sharing for a job that is en route/arrived (only if permission was already granted,
 *    so this never pops a permission dialog out of the blue) and re-picks the battery-aware interval
 */
export function BackgroundSync() {
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const { t } = useStrings();
  const labels = useMemo(() => ({ app: t("appName"), body: t("trackingOn") }), [t]);

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  useEffect(() => {
    let alive = true;
    const drain = async () => {
      await flushActions().catch(() => undefined);
      await flushPings().catch(() => undefined);
    };
    const restore = async () => {
      try {
        const today = await api.jobs("today");
        const live = today.items.find((j) => shouldShareLocation(j.status));
        if (!live || !alive) return;
        const fg = await Location.getForegroundPermissionsAsync();
        if (fg.granted) await startTracking(live.bookingId, live.status, labels);
      } catch {
        /* offline: the persisted active-tracking record and the task keep going on their own */
      }
    };
    const onActive = () => {
      void drain();
      void restore();
      void refreshTrackingPolicy(labels).catch(() => undefined);
    };
    onActive();
    const net = NetInfo.addEventListener((s) => s.isConnected && s.isInternetReachable !== false && void drain());
    const app = AppState.addEventListener("change", (s) => s === "active" && onActive());
    const power = Battery.addLowPowerModeListener(() => void refreshTrackingPolicy(labels).catch(() => undefined));
    const retry = setInterval(() => void drain(), 60_000);
    return () => {
      alive = false;
      net();
      app.remove();
      power.remove();
      clearInterval(retry);
    };
  }, [api, labels]);

  return null;
}

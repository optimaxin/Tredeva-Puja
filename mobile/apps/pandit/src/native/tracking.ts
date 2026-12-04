import * as Battery from "expo-battery";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { flushPings } from "./flush-pings";
import { trackingStore } from "./runtime";
import { samplingPolicy, shouldShareLocation, thinFixes, type AccuracyTier, type PowerState, type SamplingPolicy } from "../lib/tracking/policy";

export const LOCATION_TASK = "tredeva-pandit-location";

/**
 * The background task body. Must be registered at module load (imported from the root layout), because the OS can
 * start the app headless to deliver locations. It only appends to the persisted queue and tries one flush: all
 * decisions live in the pure modules under src/lib/tracking.
 */
TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const active = await trackingStore.readActive();
  if (!active || !shouldShareLocation(active.status)) return;
  const power = await readPower();
  const policy = samplingPolicy(active.status, power);
  const fixes = data.locations.map((l) => ({
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracy: l.coords.accuracy ?? undefined,
    ts: Math.round(l.timestamp),
  }));
  const kept = thinFixes(fixes, active.lastFix, policy);
  if (kept.length === 0) return;
  const now = Date.now();
  await trackingStore.append(kept.map((f) => ({ bookingId: active.bookingId, ...f })), now);
  const last = kept[kept.length - 1]!;
  await trackingStore.updateActive((a) => (a ? { ...a, lastFix: { lat: last.lat, lng: last.lng, ts: last.ts } } : a));
  await flushPings().catch(() => undefined);
});

async function readPower(): Promise<PowerState> {
  try {
    const [level, low, state] = await Promise.all([
      Battery.getBatteryLevelAsync(),
      Battery.isLowPowerModeEnabledAsync(),
      Battery.getBatteryStateAsync(),
    ]);
    return {
      batteryLevel: level >= 0 ? level : null,
      lowPowerMode: low,
      charging: state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL,
    };
  } catch {
    return { batteryLevel: null, lowPowerMode: false, charging: false };
  }
}

const ACCURACY: Record<AccuracyTier, Location.LocationAccuracy> = {
  high: Location.Accuracy.High,
  balanced: Location.Accuracy.Balanced,
  low: Location.Accuracy.Low,
};

export type TrackingPermission = "always" | "foreground" | "denied";

export async function trackingPermission(): Promise<TrackingPermission> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (!fg.granted) return "denied";
  const bg = await Location.getBackgroundPermissionsAsync();
  return bg.granted ? "always" : "foreground";
}

/** Asks in the order the OSes require: while-in-use first, then "always". Returns what was finally granted. */
export async function requestTrackingPermission(): Promise<TrackingPermission> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return "denied";
  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.granted ? "always" : "foreground";
}

let appliedPolicy: SamplingPolicy | null = null;

async function applyUpdates(policy: SamplingPolicy, appName: string, body: string) {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: ACCURACY[policy.accuracy],
    timeInterval: policy.timeIntervalMs,
    distanceInterval: policy.distanceIntervalM,
    deferredUpdatesInterval: policy.timeIntervalMs,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    activityType: Location.ActivityType.AutomotiveNavigation,
    // Android: a foreground service keeps the process alive with the screen off (and shows this notification).
    foregroundService: { notificationTitle: appName, notificationBody: body, notificationColor: "#1b1464" },
  });
  appliedPolicy = policy;
}

/**
 * Start sharing location for a job. Safe to call repeatedly (e.g. when the app reopens on an en-route job).
 * With only foreground permission the updates still start (they run while the app is open) and the screen says so.
 */
export async function startTracking(bookingId: string, status: string, labels: { app: string; body: string }): Promise<TrackingPermission> {
  if (!shouldShareLocation(status)) {
    await stopTracking(bookingId);
    return trackingPermission();
  }
  let perm = await trackingPermission();
  if (perm === "denied") perm = await requestTrackingPermission();
  if (perm === "denied") return perm;
  await trackingStore.updateActive((a) => ({ bookingId, status, lastFix: a?.bookingId === bookingId ? a.lastFix : null }));
  const policy = samplingPolicy(status, await readPower());
  await applyUpdates(policy, labels.app, labels.body);
  return perm;
}

/** Re-evaluates the battery-aware policy; restarts the task only when the bucket changed. Call on foreground/battery events. */
export async function refreshTrackingPolicy(labels: { app: string; body: string }): Promise<void> {
  const active = await trackingStore.readActive();
  if (!active || !shouldShareLocation(active.status)) return;
  const policy = samplingPolicy(active.status, await readPower());
  const same =
    appliedPolicy &&
    appliedPolicy.timeIntervalMs === policy.timeIntervalMs &&
    appliedPolicy.distanceIntervalM === policy.distanceIntervalM &&
    appliedPolicy.accuracy === policy.accuracy;
  if (!same) await applyUpdates(policy, labels.app, labels.body);
}

/** Stop sharing (job completed/cancelled or the pandit signed out). Pings still queued are kept for one last flush unless `drop`. */
export async function stopTracking(bookingId?: string, drop = false): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    /* task not registered: nothing to stop */
  }
  appliedPolicy = null;
  const active = await trackingStore.readActive();
  if (!bookingId || active?.bookingId === bookingId) await trackingStore.setActive(null);
  if (drop && bookingId) await trackingStore.clearBooking(bookingId);
}

export const isAndroid = Platform.OS === "android";

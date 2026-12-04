/**
 * How often to sample the GPS and how precisely. Pure so the battery trade-offs are testable. The aim is a ping every
 * ~10 s while moving to the customer (the live map), much rarer once the pandit has arrived, and gentler on a weak battery.
 */

export type TrackedStatus = "pandit_assigned" | "pandit_en_route" | "pandit_arrived" | "in_progress";
export type AccuracyTier = "high" | "balanced" | "low";

export interface PowerState {
  /** 0..1, or null when unknown. */
  batteryLevel: number | null;
  lowPowerMode: boolean;
  charging: boolean;
}

export interface SamplingPolicy {
  timeIntervalMs: number;
  distanceIntervalM: number;
  accuracy: AccuracyTier;
}

/** Statuses in which location is shared with the customer. Before departing nothing is recorded. */
export const SHARE_STATUSES: readonly string[] = ["pandit_en_route", "pandit_arrived"];

export const shouldShareLocation = (status: string): boolean => SHARE_STATUSES.includes(status);

export function samplingPolicy(status: string, power: PowerState): SamplingPolicy {
  // On the way: the live map matters. Arrived: only the geofence/“still there” signal matters.
  let policy: SamplingPolicy =
    status === "pandit_en_route"
      ? { timeIntervalMs: 10_000, distanceIntervalM: 25, accuracy: "high" }
      : { timeIntervalMs: 60_000, distanceIntervalM: 50, accuracy: "balanced" };

  const level = power.batteryLevel;
  const weak = power.lowPowerMode || (level !== null && level < 0.2 && !power.charging);
  const critical = level !== null && level < 0.08 && !power.charging;
  if (critical) {
    policy = { timeIntervalMs: Math.max(policy.timeIntervalMs * 6, 60_000), distanceIntervalM: 150, accuracy: "low" };
  } else if (weak) {
    policy = {
      timeIntervalMs: policy.timeIntervalMs * 2,
      distanceIntervalM: policy.distanceIntervalM * 2,
      accuracy: policy.accuracy === "high" ? "balanced" : "low",
    };
  }
  return policy;
}

/** Same policy bucket? Used to avoid restarting the location task on every battery tick. */
export const samePolicy = (a: SamplingPolicy, b: SamplingPolicy): boolean =>
  a.timeIntervalMs === b.timeIntervalMs && a.distanceIntervalM === b.distanceIntervalM && a.accuracy === b.accuracy;

export interface Fix {
  lat: number;
  lng: number;
  ts: number;
}

const toRad = (d: number) => (d * Math.PI) / 180;

export function distanceMeters(a: Pick<Fix, "lat" | "lng">, b: Pick<Fix, "lat" | "lng">): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The OS may deliver several buffered fixes at once. Keep a fix only if it is far enough from the last kept one
 * or old enough since it, so the queue is not flooded when the phone wakes after a long sleep.
 */
export function thinFixes<T extends Fix>(fixes: T[], last: Fix | null, policy: SamplingPolicy): T[] {
  const out: T[] = [];
  let ref = last;
  for (const f of [...fixes].sort((a, b) => a.ts - b.ts)) {
    if (
      !ref ||
      f.ts - ref.ts >= policy.timeIntervalMs * 0.8 ||
      distanceMeters(ref, f) >= policy.distanceIntervalM
    ) {
      out.push(f);
      ref = f;
    }
  }
  return out;
}

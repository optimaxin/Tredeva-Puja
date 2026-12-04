import { describe, expect, it } from "vitest";
import { distanceMeters, samplingPolicy, shouldShareLocation, thinFixes, type PowerState } from "./policy";

const full: PowerState = { batteryLevel: 0.9, lowPowerMode: false, charging: false };

describe("samplingPolicy", () => {
  it("samples often and precisely while en route", () => {
    expect(samplingPolicy("pandit_en_route", full)).toEqual({ timeIntervalMs: 10_000, distanceIntervalM: 25, accuracy: "high" });
  });
  it("relaxes once arrived", () => {
    expect(samplingPolicy("pandit_arrived", full).timeIntervalMs).toBe(60_000);
  });
  it("halves the rate on low power mode or under 20% battery", () => {
    expect(samplingPolicy("pandit_en_route", { ...full, lowPowerMode: true })).toEqual({ timeIntervalMs: 20_000, distanceIntervalM: 50, accuracy: "balanced" });
    expect(samplingPolicy("pandit_en_route", { ...full, batteryLevel: 0.15 }).timeIntervalMs).toBe(20_000);
  });
  it("does not degrade while charging", () => {
    expect(samplingPolicy("pandit_en_route", { batteryLevel: 0.1, lowPowerMode: false, charging: true }).timeIntervalMs).toBe(10_000);
  });
  it("goes minimal when critical", () => {
    expect(samplingPolicy("pandit_en_route", { ...full, batteryLevel: 0.05 })).toEqual({ timeIntervalMs: 60_000, distanceIntervalM: 150, accuracy: "low" });
  });
  it("unknown battery level is treated as fine", () => {
    expect(samplingPolicy("pandit_en_route", { batteryLevel: null, lowPowerMode: false, charging: false }).accuracy).toBe("high");
  });
  it("shares only while en route or arrived", () => {
    expect(["pandit_assigned", "pandit_en_route", "pandit_arrived", "in_progress"].map(shouldShareLocation)).toEqual([false, true, true, false]);
  });
});

describe("thinFixes", () => {
  const policy = { timeIntervalMs: 10_000, distanceIntervalM: 25, accuracy: "high" as const };
  const at = (ts: number, lat = 28.6) => ({ lat, lng: 77.2, ts });
  it("distance ~ 111 m per 0.001 degree latitude", () => {
    expect(Math.round(distanceMeters({ lat: 28.6, lng: 77.2 }, { lat: 28.601, lng: 77.2 }))).toBe(111);
  });
  it("keeps the first, then fixes that moved or waited enough", () => {
    const out = thinFixes([at(0), at(1000), at(9000), at(12000), at(13000, 28.6005)], null, policy);
    expect(out.map((f) => f.ts)).toEqual([0, 9000, 13000]);
  });
  it("respects the last kept fix and sorts input", () => {
    expect(thinFixes([at(2000), at(1000)], at(0), policy)).toEqual([]);
    expect(thinFixes([at(20000), at(1000)], at(0), policy).map((f) => f.ts)).toEqual([20000]);
  });
});

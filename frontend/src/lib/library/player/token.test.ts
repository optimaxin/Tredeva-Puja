import { describe, expect, it } from "vitest";
import {
  isExpired,
  mayRefreshOn403,
  msUntilRefresh,
  planRefresh,
  REFRESH_COOLDOWN_MS,
  REFRESH_SKEW_MS,
} from "./token";

const NOW = Date.parse("2026-01-01T10:00:00Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();

describe("token expiry", () => {
  it("knows when a token has expired", () => {
    expect(isExpired(at(-1), NOW)).toBe(true);
    expect(isExpired(at(0), NOW)).toBe(true);
    expect(isExpired(at(1), NOW)).toBe(false);
    expect(isExpired("garbage", NOW)).toBe(false);
  });
  it("schedules the proactive refresh 5 minutes before expiry", () => {
    expect(msUntilRefresh(at(60 * 60_000), NOW)).toBe(60 * 60_000 - REFRESH_SKEW_MS);
    expect(msUntilRefresh(at(60_000), NOW)).toBe(0);
    expect(msUntilRefresh(at(-5), NOW)).toBe(0);
    expect(msUntilRefresh("nope", NOW)).toBeNull();
  });
});

describe("mayRefreshOn403", () => {
  it("allows the first refresh", () => {
    expect(mayRefreshOn403({ lastRefreshAtMs: null, nowMs: NOW, failures: 0 })).toBe(
      true,
    );
  });
  it("blocks a refresh inside the cooldown, allows it after", () => {
    expect(
      mayRefreshOn403({ lastRefreshAtMs: NOW - 1000, nowMs: NOW, failures: 0 }),
    ).toBe(false);
    expect(
      mayRefreshOn403({
        lastRefreshAtMs: NOW - REFRESH_COOLDOWN_MS,
        nowMs: NOW,
        failures: 0,
      }),
    ).toBe(true);
  });
  it("gives up after repeated failures", () => {
    expect(mayRefreshOn403({ lastRefreshAtMs: null, nowMs: NOW, failures: 3 })).toBe(
      false,
    );
  });
});

describe("planRefresh", () => {
  it("keeps the position and whether it was playing", () => {
    expect(planRefresh(12_345.9, false)).toEqual({
      positionMs: 12_345,
      wasPlaying: true,
    });
    expect(planRefresh(-4, true)).toEqual({ positionMs: 0, wasPlaying: false });
  });
});

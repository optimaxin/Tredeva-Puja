import { describe, expect, it } from "vitest";
import {
  formatCountdown,
  formatDateKey,
  formatTimeIst,
  istDateKey,
  secondsUntil,
  upcomingDates,
} from "./time";

describe("IST dates", () => {
  it("uses the IST calendar day, not UTC", () => {
    // 20:00 UTC on 30 Nov is already 1 Dec 01:30 in India.
    expect(istDateKey(new Date("2026-11-30T20:00:00Z"))).toBe("2026-12-01");
    expect(istDateKey(new Date("2026-11-30T10:00:00Z"))).toBe("2026-11-30");
  });

  it("lists consecutive days starting today (IST)", () => {
    expect(upcomingDates(new Date("2026-11-30T20:00:00Z"), 3)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
  });

  it("formats a slot in IST", () => {
    expect(formatTimeIst("2026-12-01T00:30:00Z", "en")).toMatch(/6:00\s?am/i);
  });

  it("formats a date key without shifting it", () => {
    expect(formatDateKey("2026-12-01", "en", { day: "numeric", month: "short" })).toBe(
      "1 Dec",
    );
  });
});

describe("countdown", () => {
  it("counts whole seconds and never goes negative", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    expect(secondsUntil("2026-12-01T10:15:00Z", now)).toBe(900);
    expect(secondsUntil("2026-12-01T09:59:00Z", now)).toBe(0);
  });

  it("formats mm:ss", () => {
    expect(formatCountdown(900)).toBe("15:00");
    expect(formatCountdown(65)).toBe("01:05");
    expect(formatCountdown(0)).toBe("00:00");
    expect(formatCountdown(-5)).toBe("00:00");
  });
});

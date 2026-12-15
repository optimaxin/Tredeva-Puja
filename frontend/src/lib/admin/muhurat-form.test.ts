import { describe, expect, it } from "vitest";
import { isoToIst, istToIso, percentToBps, windowProblem } from "./muhurat-form";

describe("muhurat form helpers", () => {
  it("round-trips IST wall-clock through ISO", () => {
    const iso = istToIso("2026-12-20", "23:50")!;
    expect(new Date(iso).toISOString()).toBe("2026-12-20T18:20:00.000Z");
    expect(isoToIst("2026-12-20T18:20:00.000Z")).toEqual({
      date: "2026-12-20",
      time: "23:50",
    });
  });

  it("rejects malformed date or time", () => {
    expect(istToIso("", "10:00")).toBeNull();
    expect(istToIso("2026-12-20", "")).toBeNull();
    expect(istToIso("2026-13-40", "10:00")).toBeNull();
  });

  it("parses the premium percentage into basis points", () => {
    expect(percentToBps("6")).toBe(600);
    expect(percentToBps("7.5")).toBe(750);
    expect(percentToBps("0")).toBe(0);
    expect(percentToBps("31")).toBeNull();
    expect(percentToBps("abc")).toBeNull();
    expect(percentToBps("")).toBeNull();
  });

  it("validates the window: ordered and at most 24 hours", () => {
    const a = istToIso("2026-12-20", "11:00");
    expect(windowProblem(a, istToIso("2026-12-20", "12:30"))).toBe(false);
    expect(windowProblem(a, istToIso("2026-12-20", "11:00"))).toBe(true);
    expect(windowProblem(a, istToIso("2026-12-20", "10:00"))).toBe(true);
    expect(windowProblem(a, istToIso("2026-12-22", "11:00"))).toBe(true);
    expect(windowProblem(null, a)).toBe(true);
  });
});

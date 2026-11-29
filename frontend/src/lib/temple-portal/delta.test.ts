import { describe, expect, it } from "vitest";
import { capPercent, computeDelta, deltaLabel, deltaTone } from "./delta";

describe("computeDelta", () => {
  it("rounds the percent and keeps the direction", () => {
    expect(computeDelta(112, 100)).toEqual({ direction: "up", percent: 12, diff: 12 });
    expect(computeDelta(92, 100)).toEqual({ direction: "down", percent: 8, diff: -8 });
    expect(computeDelta(2, 3)).toMatchObject({ direction: "down", percent: 33 });
  });
  it("equal values are flat, including 0 and 0", () => {
    expect(computeDelta(5, 5).direction).toBe("flat");
    expect(computeDelta(0, 0).direction).toBe("flat");
  });
  it("growth from nothing is new, not an infinite percent", () => {
    expect(computeDelta(5, 0)).toEqual({ direction: "new", diff: 5 });
    expect(computeDelta(0, 5)).toMatchObject({ direction: "down", percent: 100 });
  });
  it("no previous value (comparison off) means nothing to show", () => {
    expect(computeDelta(5, undefined).direction).toBe("none");
    expect(computeDelta(5, null).direction).toBe("none");
    expect(computeDelta(5, Number.NaN).direction).toBe("none");
  });
});

describe("deltaTone", () => {
  it("crosses direction with whether more is good", () => {
    const up = computeDelta(12, 10);
    const down = computeDelta(8, 10);
    expect(deltaTone(up, true)).toBe("good");
    expect(deltaTone(down, true)).toBe("bad");
    expect(deltaTone(up, false)).toBe("bad");
    expect(deltaTone(down, false)).toBe("good");
  });
  it("is neutral for information-only numbers, flat and absent changes", () => {
    expect(deltaTone(computeDelta(12, 10), null)).toBe("neutral");
    expect(deltaTone(computeDelta(10, 10), true)).toBe("neutral");
    expect(deltaTone(computeDelta(10, undefined), true)).toBe("neutral");
  });
  it("new counts as up", () => {
    expect(deltaTone(computeDelta(3, 0), true)).toBe("good");
    expect(deltaTone(computeDelta(3, 0), false)).toBe("bad");
  });
});

describe("deltaLabel and capPercent", () => {
  it("signs the percent", () => {
    expect(deltaLabel(computeDelta(112, 100))).toBe("+12%");
    expect(deltaLabel(computeDelta(92, 100))).toBe("-8%");
    expect(deltaLabel(computeDelta(5, 5))).toBe("0%");
    expect(deltaLabel(computeDelta(5, 0))).toBe("");
  });
  it("caps absurd percentages", () => {
    expect(capPercent(computeDelta(100_000, 10)).percent).toBe(999);
    expect(capPercent(computeDelta(12, 10)).percent).toBe(20);
  });
});

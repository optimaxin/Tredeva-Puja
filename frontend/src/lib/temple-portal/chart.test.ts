import { describe, expect, it } from "vitest";
import {
  areaPath,
  compactNumber,
  labelIndexes,
  linePath,
  nearestIndex,
  niceScale,
  scaleX,
  scaleY,
  summarise,
} from "./chart";

describe("niceScale", () => {
  it("rounds the top up to a clean step", () => {
    expect(niceScale(87)).toMatchObject({ max: 100, step: 25 });
    expect(niceScale(87).ticks).toEqual([0, 25, 50, 75, 100]);
    expect(niceScale(4200).max).toBe(6000);
    expect(niceScale(3).ticks).toEqual(
      [0, 1, 2, 3, 4].slice(0, niceScale(3).ticks.length),
    );
  });
  it("gives a usable axis for no data", () => {
    expect(niceScale(0).max).toBeGreaterThan(0);
    expect(niceScale(Number.NaN).ticks[0]).toBe(0);
  });
});

describe("scales", () => {
  it("y grows upward from the baseline, x spreads the points", () => {
    expect(scaleY(0, 100, 200)).toBe(200);
    expect(scaleY(100, 100, 200)).toBe(0);
    expect(scaleY(50, 100, 200)).toBe(100);
    expect(scaleY(5, 0, 200)).toBe(200);
    expect(scaleX(0, 5, 400)).toBe(0);
    expect(scaleX(4, 5, 400)).toBe(400);
    expect(scaleX(0, 1, 400)).toBe(200);
  });
  it("nearestIndex clamps to the data", () => {
    expect(nearestIndex(-20, 5, 400)).toBe(0);
    expect(nearestIndex(9999, 5, 400)).toBe(4);
    expect(nearestIndex(200, 5, 400)).toBe(2);
    expect(nearestIndex(10, 1, 400)).toBe(0);
  });
});

describe("paths", () => {
  const pts = [
    { x: 0, y: 10 },
    { x: 50, y: 20 },
  ];
  it("line and closed area", () => {
    expect(linePath(pts)).toBe("M0.0 10.0 L50.0 20.0");
    expect(areaPath(pts, 100)).toBe("M0.0 10.0 L50.0 20.0 L50.0 100 L0.0 100 Z");
    expect(areaPath([], 100)).toBe("");
  });
});

describe("labelIndexes", () => {
  it("prints every label when they fit, else spreads them and keeps the first and last", () => {
    expect(labelIndexes(3, 6)).toEqual([0, 1, 2]);
    const spread = labelIndexes(30, 5);
    expect(spread).toHaveLength(5);
    expect(spread[0]).toBe(0);
    expect(spread[4]).toBe(29);
    expect(labelIndexes(0, 5)).toEqual([]);
  });
});

describe("compactNumber and summarise", () => {
  it("uses the Indian system", () => {
    expect(compactNumber(950)).toBe("950");
    expect(compactNumber(12_000)).toBe("12K");
    expect(compactNumber(250_000)).toBe("2.5L");
    expect(compactNumber(25_000_000)).toBe("2.5Cr");
  });
  it("summarise finds the total, the peak and ignores an all-zero peak", () => {
    const s = summarise([
      { bucket: "2026-11-01", value: 0 },
      { bucket: "2026-11-02", value: 7 },
      { bucket: "2026-11-03", value: 3 },
    ]);
    expect(s).toEqual({
      total: 10,
      peak: { bucket: "2026-11-02", value: 7 },
      nonZeroBuckets: 2,
    });
    expect(summarise([{ bucket: "2026-11-01", value: 0 }]).peak).toBeNull();
    expect(summarise([]).total).toBe(0);
  });
});

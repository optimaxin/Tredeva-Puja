import { describe, expect, it } from "vitest";
import { barFractions, bucketLabel, compactNumber, isMoneyMetric, labelIndexes, summarise } from "./chart";

describe("chart helpers", () => {
  it("compacts numbers in the Indian system", () => {
    expect(compactNumber(950)).toBe("950");
    expect(compactNumber(12000)).toBe("12K");
    expect(compactNumber(340000)).toBe("3.4L");
    expect(compactNumber(12000000)).toBe("1.2Cr");
  });
  it("knows which metrics are money", () => {
    expect(isMoneyMetric("chadawa_offering")).toBe(true);
    expect(isMoneyMetric("puja_gross")).toBe(true);
    expect(isMoneyMetric("puja_bookings")).toBe(false);
  });
  it("summarises a series", () => {
    expect(summarise([])).toEqual({ total: 0, peak: null, nonZeroBuckets: 0 });
    const s = summarise([{ bucket: "2026-12-01", value: 0 }, { bucket: "2026-12-02", value: 5 }, { bucket: "2026-12-03", value: 2 }]);
    expect(s.total).toBe(7);
    expect(s.peak?.bucket).toBe("2026-12-02");
    expect(s.nonZeroBuckets).toBe(2);
  });
  it("scales bars to the tallest", () => {
    expect(barFractions([{ bucket: "a", value: 0 }, { bucket: "b", value: 50 }, { bucket: "c", value: 100 }])).toEqual([0, 0.5, 1]);
    expect(barFractions([{ bucket: "a", value: 0 }])).toEqual([0]);
  });
  it("spreads x labels without collisions", () => {
    expect(labelIndexes(3, 4)).toEqual([0, 1, 2]);
    expect(labelIndexes(31, 4)).toEqual([0, 10, 20, 30]);
    expect(labelIndexes(0, 4)).toEqual([]);
  });
  it("labels buckets", () => {
    expect(bucketLabel("day", "2026-12-01", "en", (d) => `Week of ${d}`)).toBe("1 Dec 2026");
    expect(bucketLabel("week", "2026-12-01", "en", (d) => `Week of ${d}`)).toBe("Week of 1 Dec 2026");
    expect(bucketLabel("month", "2026-12-01", "en", (d) => d)).toBe("Dec 2026");
  });
});

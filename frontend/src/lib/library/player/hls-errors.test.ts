import { describe, expect, it } from "vitest";
import { classifyHlsError } from "./hls-errors";
import { formatClock, parseClock, durationMinutes } from "./format";
import { qualityOptions } from "./quality";

describe("classifyHlsError", () => {
  it("refreshes the token on a 403, fatal or not", () => {
    expect(
      classifyHlsError({ type: "networkError", fatal: true, response: { code: 403 } }),
    ).toBe("refresh-token");
    expect(
      classifyHlsError({ type: "networkError", fatal: false, response: { code: 403 } }),
    ).toBe("refresh-token");
  });
  it("retries other fatal network errors and recovers media errors", () => {
    expect(
      classifyHlsError({ type: "networkError", fatal: true, response: { code: 500 } }),
    ).toBe("retry-network");
    expect(classifyHlsError({ type: "networkError", fatal: true })).toBe("retry-network");
    expect(classifyHlsError({ type: "mediaError", fatal: true })).toBe("recover-media");
  });
  it("ignores non-fatal errors and fails on other fatal ones", () => {
    expect(classifyHlsError({ type: "mediaError", fatal: false })).toBe("ignore");
    expect(classifyHlsError({ type: "otherError", fatal: true })).toBe("fail");
  });
});

describe("format", () => {
  it("formats clocks", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65_000)).toBe("1:05");
    expect(formatClock(3_723_000)).toBe("1:02:03");
    expect(formatClock(-5)).toBe("0:00");
  });
  it("parses clocks", () => {
    expect(parseClock("1:05")).toBe(65_000);
    expect(parseClock("1:02:03")).toBe(3_723_000);
    expect(parseClock("90")).toBe(90_000);
    expect(parseClock("0:07.5")).toBe(7_500);
    expect(parseClock("")).toBeNull();
    expect(parseClock("1:75")).toBeNull();
    expect(parseClock("a:b")).toBeNull();
    expect(parseClock("1:2:3:4")).toBeNull();
  });
  it("rounds minutes up to at least 1", () => {
    expect(durationMinutes(10)).toBe(1);
    expect(durationMinutes(600)).toBe(10);
  });
});

describe("qualityOptions", () => {
  it("lists Auto first, then heights high to low without duplicates", () => {
    expect(
      qualityOptions([
        { height: 480 },
        { height: 1080 },
        { height: 720 },
        { height: 720 },
      ]),
    ).toEqual([
      { index: -1, height: null },
      { index: 1, height: 1080 },
      { index: 2, height: 720 },
      { index: 0, height: 480 },
    ]);
    expect(qualityOptions([])).toEqual([{ index: -1, height: null }]);
  });
});

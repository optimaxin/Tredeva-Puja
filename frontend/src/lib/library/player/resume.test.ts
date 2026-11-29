import { describe, expect, it } from "vitest";
import { isCompleted, keepCompleted, resumePositionMs } from "./resume";

describe("isCompleted", () => {
  it("is true from 95 % of the duration", () => {
    expect(isCompleted(949, 1000)).toBe(false);
    expect(isCompleted(950, 1000)).toBe(true);
    expect(isCompleted(1000, 1000)).toBe(true);
  });
  it("never completes on an unknown duration", () => {
    expect(isCompleted(10, 0)).toBe(false);
    expect(isCompleted(10, NaN)).toBe(false);
  });
  it("never un-completes", () => {
    expect(keepCompleted(true, 0, 1000)).toBe(true);
    expect(keepCompleted(false, 960, 1000)).toBe(true);
    expect(keepCompleted(false, 10, 1000)).toBe(false);
  });
});

describe("resumePositionMs", () => {
  const duration = 600_000;
  it("starts from the beginning with no or a tiny saved position", () => {
    expect(resumePositionMs({ savedMs: null, durationMs: duration })).toBe(0);
    expect(resumePositionMs({ savedMs: undefined, durationMs: duration })).toBe(0);
    expect(resumePositionMs({ savedMs: 4_999, durationMs: duration })).toBe(0);
  });
  it("rewinds 3 s from a real saved position", () => {
    expect(resumePositionMs({ savedMs: 5_000, durationMs: duration })).toBe(2_000);
    expect(resumePositionMs({ savedMs: 120_000, durationMs: duration })).toBe(117_000);
  });
  it("restarts a finished video", () => {
    expect(resumePositionMs({ savedMs: 570_000, durationMs: duration })).toBe(0);
    expect(resumePositionMs({ savedMs: 599_000, durationMs: duration })).toBe(0);
  });
  it("still rewinds when the duration is unknown", () => {
    expect(resumePositionMs({ savedMs: 60_000, durationMs: null })).toBe(57_000);
  });
});

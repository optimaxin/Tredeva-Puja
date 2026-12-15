import { describe, expect, it } from "vitest";
import type { MantraMarker, StepMarker } from "../types";
import {
  activeMantra,
  activeStepIndex,
  lastStartedIndex,
  mantraLines,
  nextStepStart,
  previousStepStart,
  sortByStart,
} from "./markers";

const mantra = (id: string, startMs: number, endMs: number, over = {}): MantraMarker => ({
  id,
  startMs,
  endMs,
  textHi: `hi-${id}`,
  ...over,
});
const step = (id: string, startMs: number, endMs?: number): StepMarker => ({
  id,
  startMs,
  ...(endMs !== undefined ? { endMs } : {}),
  titleEn: id,
  titleHi: id,
});

describe("lastStartedIndex", () => {
  const list = [{ startMs: 0 }, { startMs: 1000 }, { startMs: 5000 }];
  it("finds the last marker that started", () => {
    expect(lastStartedIndex(list, -1)).toBe(-1);
    expect(lastStartedIndex(list, 0)).toBe(0);
    expect(lastStartedIndex(list, 999)).toBe(0);
    expect(lastStartedIndex(list, 1000)).toBe(1);
    expect(lastStartedIndex(list, 99999)).toBe(2);
    expect(lastStartedIndex([], 5)).toBe(-1);
  });
});

describe("activeMantra", () => {
  const list = sortByStart([mantra("b", 5000, 8000), mantra("a", 1000, 3000)]);
  it("is null before the first, between mantras and after the last", () => {
    expect(activeMantra(list, 500)).toBeNull();
    expect(activeMantra(list, 3000)).toBeNull();
    expect(activeMantra(list, 4000)).toBeNull();
    expect(activeMantra(list, 8000)).toBeNull();
  });
  it("is the mantra whose window contains the time (start inclusive, end exclusive)", () => {
    expect(activeMantra(list, 1000)?.id).toBe("a");
    expect(activeMantra(list, 2999)?.id).toBe("a");
    expect(activeMantra(list, 5000)?.id).toBe("b");
    expect(activeMantra(list, 7999)?.id).toBe("b");
  });
  it("is null for an empty list", () => {
    expect(activeMantra([], 10)).toBeNull();
  });
});

describe("steps", () => {
  const steps = sortByStart([
    step("s2", 60_000),
    step("s1", 0),
    step("s3", 120_000, 150_000),
  ]);
  it("finds the current step; a step with an end stops being current", () => {
    expect(activeStepIndex(steps, 0)).toBe(0);
    expect(activeStepIndex(steps, 59_999)).toBe(0);
    expect(activeStepIndex(steps, 60_000)).toBe(1);
    expect(activeStepIndex(steps, 125_000)).toBe(2);
    expect(activeStepIndex(steps, 150_000)).toBe(-1);
    expect(activeStepIndex([], 1)).toBe(-1);
  });
  it("is -1 before the first step starts", () => {
    expect(activeStepIndex([step("x", 5000)], 100)).toBe(-1);
  });
  it("previous restarts the current step after 3 s, else goes to the one before", () => {
    expect(previousStepStart(steps, 70_000)).toBe(60_000);
    expect(previousStepStart(steps, 61_000)).toBe(0);
    expect(previousStepStart(steps, 1000)).toBe(0);
    expect(previousStepStart([], 1000)).toBe(0);
  });
  it("next is the following step start, or null on the last", () => {
    expect(nextStepStart(steps, 0)).toBe(60_000);
    expect(nextStepStart(steps, 125_000)).toBeNull();
    expect(nextStepStart(steps, -5)).toBe(0);
  });
});

describe("mantraLines", () => {
  const m = mantra("a", 0, 1000, { transliteration: "om namah", textEn: "Salutations" });
  it("always leads with Devanagari", () => {
    expect(mantraLines(m, "hi").primary).toBe("hi-a");
    expect(mantraLines(m, "en").primary).toBe("hi-a");
  });
  it("hi shows the transliteration only; en adds the English meaning", () => {
    expect(mantraLines(m, "hi").secondary).toEqual(["om namah"]);
    expect(mantraLines(m, "en").secondary).toEqual(["om namah", "Salutations"]);
  });
  it("skips absent and blank lines", () => {
    expect(mantraLines(mantra("b", 0, 1), "en").secondary).toEqual([]);
    expect(
      mantraLines(mantra("c", 0, 1, { transliteration: "  ", textEn: "x" }), "en")
        .secondary,
    ).toEqual(["x"]);
  });
});

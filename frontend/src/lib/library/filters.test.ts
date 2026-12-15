import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  activeFilterCount,
  filtersToParams,
  filtersToSearch,
  hasActiveFilters,
  parseFilters,
} from "./filters";
import { isoDuration, pickText } from "./format";

describe("library filters", () => {
  it("round-trips through the URL and drops unknown enum values", () => {
    const f = parseFilters(
      "?q=ganesh&deity=ganesha&difficulty=beginner&access=free&puja=x",
    );
    expect(f).toMatchObject({
      q: "ganesh",
      deity: "ganesha",
      difficulty: "beginner",
      access: "free",
      puja: "x",
    });
    expect(filtersToSearch(f)).toBe(
      "?q=ganesh&deity=ganesha&puja=x&difficulty=beginner&access=free",
    );
    expect(parseFilters("?difficulty=expert&access=paid")).toEqual(EMPTY_FILTERS);
    expect(filtersToSearch(EMPTY_FILTERS)).toBe("");
  });
  it("counts the chip filters (not the search text)", () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, q: "a" })).toBe(true);
    expect(
      activeFilterCount({ ...EMPTY_FILTERS, q: "a", deity: "d", access: "free" }),
    ).toBe(2);
  });
  it("builds API params with a page size and the cursor", () => {
    expect(filtersToParams({ ...EMPTY_FILTERS, q: " om " }, "c1")).toMatchObject({
      q: "om",
      cursor: "c1",
      limit: 24,
      deity: undefined,
    });
  });
});

describe("format helpers", () => {
  it("falls back to the other language when a text is empty", () => {
    expect(pickText("Hello", "नमस्ते", "hi")).toBe("नमस्ते");
    expect(pickText("Hello", "", "hi")).toBe("Hello");
    expect(pickText("", "नमस्ते", "en")).toBe("नमस्ते");
  });
  it("writes ISO durations", () => {
    expect(isoDuration(750)).toBe("PT12M30S");
    expect(isoDuration(3600)).toBe("PT1H");
    expect(isoDuration(0)).toBe("PT0S");
  });
});

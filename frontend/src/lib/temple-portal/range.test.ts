import { describe, expect, it } from "vitest";
import {
  MAX_RANGE_DAYS,
  addDays,
  defaultBucket,
  matchPreset,
  previousRange,
  rangeForPreset,
  rangeLength,
  rangeProblem,
  todayIst,
} from "./range";

// 2026-11-29 20:00 UTC is 2026-11-30 01:30 IST: the IST day is already the 30th.
const NOW = new Date("2026-11-29T20:00:00Z");

describe("todayIst", () => {
  it("is the India calendar day, not the UTC one", () => {
    expect(todayIst(NOW)).toBe("2026-11-30");
    expect(todayIst(new Date("2026-11-29T18:29:59Z"))).toBe("2026-11-29");
    expect(todayIst(new Date("2026-11-29T18:30:00Z"))).toBe("2026-11-30");
  });
});

describe("addDays", () => {
  it("crosses month, year and leap day boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});

describe("rangeForPreset (IST)", () => {
  it("today and the rolling windows are inclusive of today", () => {
    expect(rangeForPreset("today", NOW)).toEqual({
      from: "2026-11-30",
      to: "2026-11-30",
    });
    expect(rangeForPreset("last7", NOW)).toEqual({
      from: "2026-11-24",
      to: "2026-11-30",
    });
    expect(rangeForPreset("last30", NOW)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(rangeLength(rangeForPreset("last90", NOW))).toBe(90);
  });
  it("this month starts on the 1st, last month is the whole previous month", () => {
    expect(rangeForPreset("thisMonth", NOW)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(rangeForPreset("lastMonth", NOW)).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
  });
  it("last month wraps the year and handles February", () => {
    expect(rangeForPreset("lastMonth", new Date("2027-01-10T06:00:00Z"))).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(rangeForPreset("lastMonth", new Date("2028-03-10T06:00:00Z"))).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });
  it("the financial year runs from 1 April", () => {
    expect(rangeForPreset("thisFy", NOW).from).toBe("2026-04-01");
    expect(rangeForPreset("thisFy", new Date("2027-02-10T06:00:00Z")).from).toBe(
      "2026-04-01",
    );
    expect(rangeForPreset("thisFy", new Date("2027-04-01T06:00:00Z")).from).toBe(
      "2027-04-01",
    );
  });
  it("matchPreset finds the preset a range equals, else null", () => {
    expect(matchPreset(rangeForPreset("last7", NOW), NOW)).toBe("last7");
    expect(matchPreset({ from: "2026-11-02", to: "2026-11-05" }, NOW)).toBeNull();
  });
});

describe("rangeProblem", () => {
  it("accepts up to 366 days and refuses more", () => {
    expect(rangeProblem({ from: "2026-01-01", to: "2026-01-01" })).toBeNull();
    expect(rangeProblem({ from: "2025-11-30", to: "2026-11-30" })).toBeNull(); // 366 days
    expect(MAX_RANGE_DAYS).toBe(366);
    expect(rangeProblem({ from: "2025-11-29", to: "2026-11-30" })).toBe("tooLong"); // 367
  });
  it("refuses blanks, junk and reversed ranges", () => {
    expect(rangeProblem({ from: "", to: "2026-11-30" })).toBe("invalid");
    expect(rangeProblem({ from: "2026-13-40", to: "2026-11-30" })).toBe("invalid");
    expect(rangeProblem({ from: "2026-11-30", to: "2026-11-01" })).toBe("order");
  });
});

describe("previousRange", () => {
  it("is the same length, ending the day before the range starts", () => {
    expect(previousRange({ from: "2026-11-01", to: "2026-11-30" })).toEqual({
      from: "2026-10-02",
      to: "2026-10-31",
    });
    expect(previousRange({ from: "2026-11-30", to: "2026-11-30" })).toEqual({
      from: "2026-11-29",
      to: "2026-11-29",
    });
  });
  it("is null for an invalid range", () => {
    expect(previousRange({ from: "x", to: "y" })).toBeNull();
  });
});

describe("defaultBucket", () => {
  it("days for a month or less, weeks up to about four months, months beyond", () => {
    expect(defaultBucket({ from: "2026-11-01", to: "2026-11-30" })).toBe("day");
    expect(defaultBucket({ from: "2026-09-01", to: "2026-11-30" })).toBe("week");
    expect(defaultBucket({ from: "2026-01-01", to: "2026-11-30" })).toBe("month");
  });
});

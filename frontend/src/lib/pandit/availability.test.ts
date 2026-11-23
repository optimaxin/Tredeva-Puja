import { describe, expect, it } from "vitest";
import {
  TIME_OPTIONS,
  todayInIndia,
  validateBlockedDates,
  validateWeekly,
} from "./availability";

const w = (weekday: number, start: string, end: string) => ({ weekday, start, end });

describe("validateWeekly", () => {
  it("accepts an empty schedule and sensible windows", () => {
    expect(validateWeekly([])).toBeNull();
    expect(
      validateWeekly([
        w(1, "06:00", "12:00"),
        w(1, "16:00", "20:00"),
        w(0, "05:30", "08:00"),
      ]),
    ).toBeNull();
  });

  it("flags end before start and zero-length windows", () => {
    expect(validateWeekly([w(2, "12:00", "06:00")])).toEqual({
      weekday: 2,
      problem: "range",
    });
    expect(validateWeekly([w(2, "12:00", "12:00")])).toEqual({
      weekday: 2,
      problem: "range",
    });
  });

  it("flags overlaps but allows touching windows", () => {
    expect(validateWeekly([w(3, "06:00", "12:00"), w(3, "11:30", "14:00")])).toEqual({
      weekday: 3,
      problem: "overlap",
    });
    expect(validateWeekly([w(3, "06:00", "12:00"), w(3, "12:00", "14:00")])).toBeNull();
  });

  it("allows at most 3 windows a day", () => {
    const four = [
      w(4, "05:00", "06:00"),
      w(4, "07:00", "08:00"),
      w(4, "09:00", "10:00"),
      w(4, "11:00", "12:00"),
    ];
    expect(validateWeekly(four)).toEqual({ weekday: 4, problem: "tooMany" });
  });

  it("requires 30-minute granularity", () => {
    expect(validateWeekly([w(5, "06:10", "12:00")])).toEqual({
      weekday: 5,
      problem: "granularity",
    });
  });

  it("offers only 30-minute times", () => {
    expect(TIME_OPTIONS[0]).toBe("04:00");
    expect(TIME_OPTIONS.at(-1)).toBe("23:30");
    expect(TIME_OPTIONS.every((t) => /^\d{2}:(00|30)$/.test(t))).toBe(true);
  });
});

describe("validateBlockedDates", () => {
  const today = "2026-11-24";
  it("accepts today and later, rejects past, duplicates, junk", () => {
    expect(
      validateBlockedDates([{ date: "2026-11-24", reason: null }], today),
    ).toBeNull();
    expect(validateBlockedDates([{ date: "2026-11-23", reason: null }], today)).toBe(
      "past",
    );
    expect(
      validateBlockedDates(
        [
          { date: "2026-12-01", reason: null },
          { date: "2026-12-01", reason: "x" },
        ],
        today,
      ),
    ).toBe("duplicate");
    expect(validateBlockedDates([{ date: "01/12/2026", reason: null }], today)).toBe(
      "invalid",
    );
    expect(
      validateBlockedDates([{ date: "2026-12-01", reason: "x".repeat(121) }], today),
    ).toBe("reasonTooLong");
  });

  it("caps the list at 120 dates", () => {
    const many = Array.from({ length: 121 }, (_, i) => ({
      date: new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
      reason: null,
    }));
    expect(validateBlockedDates(many, today)).toBe("tooMany");
  });
});

describe("todayInIndia", () => {
  it("uses the Asia/Kolkata calendar day", () => {
    // 20:00 UTC on the 23rd is already the 24th in India (UTC+5:30).
    expect(todayInIndia(new Date("2026-11-23T20:00:00Z"))).toBe("2026-11-24");
    expect(todayInIndia(new Date("2026-11-23T10:00:00Z"))).toBe("2026-11-23");
  });
});

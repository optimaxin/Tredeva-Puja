import { describe, expect, it } from "vitest";
import { bpsToPercent, groupByMonth, mondayIndex } from "./calendar";
import { upcomingDates } from "./time";

describe("booking calendar", () => {
  it("numbers weekdays Monday-first", () => {
    expect(mondayIndex("2026-12-14")).toBe(0); // Monday
    expect(mondayIndex("2026-12-20")).toBe(6); // Sunday
  });

  it("covers the next 30 days from today, split at the month end", () => {
    const keys = upcomingDates(new Date("2026-12-15T04:00:00Z"), 30);
    expect(keys[0]).toBe("2026-12-15");
    expect(keys.at(-1)).toBe("2027-01-13");
    const months = groupByMonth(keys);
    expect(months.map((m) => [m.month, m.days.length])).toEqual([
      ["2026-12", 17],
      ["2027-01", 13],
    ]);
    expect(months[0]!.lead).toBe(1); // 15 Dec 2026 is a Tuesday
    expect(months[1]!.lead).toBe(4); // 1 Jan 2027 is a Friday
  });

  it("formats the premium", () => {
    expect(bpsToPercent(600)).toBe("6");
    expect(bpsToPercent(750)).toBe("7.5");
  });
});

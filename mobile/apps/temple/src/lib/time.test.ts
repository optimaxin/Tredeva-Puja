import { describe, expect, it } from "vitest";
import { formatDateIst, formatDateTimeIst, formatTimeIst, isoToIstLocal, istDateKey, istLocalToIso, rangeDaysInclusive } from "./time";

describe("IST time", () => {
  it("finds the IST calendar day", () => {
    expect(istDateKey(new Date("2026-12-01T18:29:00Z"))).toBe("2026-12-01");
    expect(istDateKey(new Date("2026-12-01T18:30:00Z"))).toBe("2026-12-02");
  });
  it("converts IST wall clock to an instant and back", () => {
    expect(istLocalToIso("2026-12-01T06:30")).toBe("2026-12-01T01:00:00.000Z");
    expect(isoToIstLocal("2026-12-01T01:00:00.000Z")).toBe("2026-12-01T06:30");
    expect(istLocalToIso("2026-12-01 06:30")).toBeNull();
    expect(istLocalToIso("nonsense")).toBeNull();
  });
  it("counts inclusive days", () => {
    expect(rangeDaysInclusive("2026-12-01", "2026-12-01")).toBe(1);
    expect(rangeDaysInclusive("2026-12-01", "2026-12-31")).toBe(31);
    expect(rangeDaysInclusive("2026-12-02", "2026-12-01")).toBeNull();
    expect(rangeDaysInclusive("x", "2026-12-01")).toBeNull();
  });
  it("formats in IST without Intl", () => {
    const iso = "2026-11-25T01:00:00.000Z"; // 06:30 IST, a Wednesday
    expect(formatTimeIst(iso, "en")).toBe("6:30 am");
    expect(formatTimeIst("2026-11-25T08:00:00.000Z", "en")).toBe("1:30 pm");
    expect(formatTimeIst("2026-11-25T18:30:00.000Z", "en")).toBe("12:00 am");
    expect(formatDateIst(iso, "en")).toBe("25 Nov 2026");
    expect(formatDateTimeIst(iso, "en")).toBe("Wed, 25 Nov 2026, 6:30 am");
    expect(formatDateTimeIst(iso, "hi")).toContain("नव॰");
  });
});

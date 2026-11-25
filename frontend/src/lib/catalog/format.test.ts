import { describe, expect, it } from "vitest";
import {
  formatDateRange,
  formatDuration,
  formatPaise,
  motifFor,
  pickText,
  priceForSchema,
  primaryMode,
} from "./format";

describe("pickText", () => {
  it("prefers the active locale and falls back to the other language", () => {
    expect(pickText("Ganesh", "गणेश", "hi")).toBe("गणेश");
    expect(pickText("Ganesh", "गणेश", "en")).toBe("Ganesh");
    expect(pickText("Ganesh", null, "hi")).toBe("Ganesh");
    expect(pickText("  ", "गणेश", "en")).toBe("गणेश");
    expect(pickText(null, undefined, "en")).toBe("");
  });
});

describe("formatPaise", () => {
  it("formats whole rupees without decimals and keeps paise when present", () => {
    expect(formatPaise(249900, "en")).toBe("₹2,499");
    expect(formatPaise(249950, "en")).toBe("₹2,499.50");
    expect(formatPaise(0, "en")).toBe("₹0");
  });
  it("uses Indian digit grouping", () => {
    expect(formatPaise(12345600, "en")).toBe("₹1,23,456");
  });
});

describe("formatDuration", () => {
  it("renders minutes, hours and both", () => {
    expect(formatDuration(45, "en")).toBe("45 min");
    expect(formatDuration(120, "en")).toBe("2 hr");
    expect(formatDuration(90, "en")).toBe("1 hr 30 min");
  });
  it("renders Hindi units", () => {
    expect(formatDuration(90, "hi")).toContain("घंटे");
    expect(formatDuration(90, "hi")).toContain("मिनट");
  });
});

describe("priceForSchema", () => {
  it("is a plain decimal string in rupees", () => {
    expect(priceForSchema(249900)).toBe("2499");
    expect(priceForSchema(249950)).toBe("2499.50");
  });
});

describe("formatDateRange", () => {
  it("handles a single day, the same month and across months", () => {
    expect(formatDateRange("2026-11-12", "2026-11-12", "en")).toBe("12 Nov 2026");
    expect(formatDateRange("2026-11-12", "2026-11-14", "en")).toBe("12 – 14 Nov 2026");
    expect(formatDateRange("2026-10-30", "2026-11-02", "en")).toBe("30 Oct – 2 Nov 2026");
  });
});

describe("primaryMode / motifFor", () => {
  it("prefers offline", () => {
    const modes = [
      { mode: "online" as const, durationMinutes: 60, basePricePaise: null },
      { mode: "offline" as const, durationMinutes: 90, basePricePaise: null },
    ];
    expect(primaryMode(modes)?.mode).toBe("offline");
    expect(primaryMode([])).toBeNull();
  });
  it("picks a stable motif per slug", () => {
    expect(motifFor("satyanarayan-katha")).toBe(motifFor("satyanarayan-katha"));
  });
});

import { describe, expect, it } from "vitest";
import {
  appendRow,
  blankRow,
  configIssues,
  isFixedList,
  isLockedField,
  bpsToFactorText,
  bpsToPercentText,
  factorTextToBps,
  getAt,
  humanize,
  kindOf,
  numberText,
  paiseToRupeesText,
  percentTextToBps,
  removeAt,
  rupeesTextToPaise,
  sameConfig,
  setAt,
} from "./config-form";

const doc = {
  gstBps: 1800,
  urgency: [
    { maxLeadMinutes: 240, premiumBps: 2000 },
    { maxLeadMinutes: 720, premiumBps: 1000 },
  ],
  nested: { a: { b: 1 } },
};

describe("path helpers", () => {
  it("reads nested values and returns undefined for a missing path", () => {
    expect(getAt(doc, ["urgency", 1, "premiumBps"])).toBe(1000);
    expect(getAt(doc, ["nope", "x"])).toBeUndefined();
  });

  it("sets immutably", () => {
    const next = setAt(doc, ["urgency", 0, "premiumBps"], 2500);
    expect(next.urgency[0]!.premiumBps).toBe(2500);
    expect(doc.urgency[0]!.premiumBps).toBe(2000);
    expect(next.urgency[1]).toBe(doc.urgency[1]);
  });

  it("removes and appends array rows without touching the original", () => {
    expect(removeAt(doc, ["urgency"], 0).urgency).toEqual([
      { maxLeadMinutes: 720, premiumBps: 1000 },
    ]);
    const grown = appendRow(doc, ["urgency"]);
    expect(grown.urgency).toHaveLength(3);
    expect(grown.urgency[2]).toEqual(doc.urgency[1]);
    expect(grown.urgency[2]).not.toBe(doc.urgency[1]);
    expect(doc.urgency).toHaveLength(2);
  });
});

describe("kinds and labels", () => {
  it("classifies leaves by key suffix and type", () => {
    expect(kindOf("gstBps", 1800)).toBe("bps");
    expect(kindOf("adminApprovalAbovePaise", 500000)).toBe("paise");
    expect(kindOf("slotStepMinutes", 30)).toBe("number");
    expect(kindOf("enabled", true)).toBe("boolean");
    expect(kindOf("sac", "999799")).toBe("string");
    expect(kindOf("urgency", [])).toBeNull();
  });

  it("makes readable labels", () => {
    expect(humanize("afterAssignmentBps")).toBe("After assignment");
    expect(humanize("slot_step_minutes")).toBe("Slot step minutes");
    expect(humanize("gst")).toBe("Gst");
  });
});

describe("unit conversions", () => {
  it("converts bps to percent text and back", () => {
    expect(bpsToPercentText(1850)).toBe("18.5");
    expect(percentTextToBps("18.5")).toBe(1850);
    expect(percentTextToBps("100")).toBe(10000);
    expect(percentTextToBps("abc")).toBeNull();
    expect(percentTextToBps("-1")).toBeNull();
    expect(percentTextToBps("1.")).toBeNull();
  });

  it("converts paise to rupees text and back, rounding half-up to a paisa", () => {
    expect(paiseToRupeesText(500000)).toBe("5000");
    expect(rupeesTextToPaise("5000")).toBe(500000);
    expect(rupeesTextToPaise("24.99")).toBe(2499);
    expect(rupeesTextToPaise("")).toBeNull();
  });

  it("parses plain numbers", () => {
    expect(numberText("30")).toBe(30);
    expect(numberText("x")).toBeNull();
    // The backend's plain numbers (minutes, hours) are integers.
    expect(numberText("1.5")).toBeNull();
  });

  it("multipliers must be at least x1.0", () => {
    expect(factorTextToBps("1.25")).toBe(12500);
    expect(factorTextToBps("1")).toBe(10000);
    expect(factorTextToBps("0.9")).toBeNull();
    // The backend caps multipliers at x3.00.
    expect(factorTextToBps("3")).toBe(30000);
    expect(factorTextToBps("3.01")).toBeNull();
    expect(bpsToFactorText(15000)).toBe("1.5");
  });
});

describe("sameConfig", () => {
  it("ignores key order", () => {
    expect(sameConfig({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 })).toBe(true);
    expect(sameConfig({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe("rows the backend schema accepts (pricing/config.ts)", () => {
  const config = {
    tiers: [
      { tier: "standard", premiumBps: 0 },
      { tier: "senior", premiumBps: 2000 },
    ],
    urgencyRules: [
      { maxLeadMinutes: 360, premiumBps: 1500 },
      { maxLeadMinutes: 1440, premiumBps: 500 },
    ],
    timeOfDayWindows: [
      { code: "early_morning", startHour: 5, endHour: 7, premiumBps: 500 },
      { code: "late_night", startHour: 21, endHour: 4, premiumBps: 1500 },
    ],
  };

  it("a new urgency rule has a strictly larger maxLeadMinutes", () => {
    const next = appendRow(config, ["urgencyRules"]);
    expect(next.urgencyRules[2]).toEqual({ maxLeadMinutes: 2880, premiumBps: 0 });
    expect(blankRow("urgencyRules", [])).toEqual({ maxLeadMinutes: 360, premiumBps: 0 });
  });

  it("a new time-of-day window has a fresh code and a free hour", () => {
    const next = appendRow(config, ["timeOfDayWindows"]);
    expect(next.timeOfDayWindows[2]).toEqual({
      code: "window_3",
      startHour: 4,
      endHour: 5,
      premiumBps: 0,
    });
  });

  it("adds no window when the whole day is covered", () => {
    const day = [
      { code: "a", startHour: 0, endHour: 12, premiumBps: 0 },
      { code: "b", startHour: 12, endHour: 24, premiumBps: 0 },
    ];
    expect(blankRow("timeOfDayWindows", day)).toBeUndefined();
    expect(appendRow({ timeOfDayWindows: day }, ["timeOfDayWindows"])).toEqual({
      timeOfDayWindows: day,
    });
  });

  it("the tier list is fixed and the tier name is locked", () => {
    expect(isFixedList("tiers")).toBe(true);
    expect(isFixedList("urgencyRules")).toBe(false);
    expect(isLockedField(["tiers", 0, "tier"])).toBe(true);
    expect(isLockedField(["tiers", 0, "premiumBps"])).toBe(false);
    expect(isLockedField(["timeOfDayWindows", 0, "code"])).toBe(false);
  });
});

describe("configIssues", () => {
  it("reads the backend's { path, message } list", () => {
    expect(
      configIssues([
        { path: "tiers", message: "the standard tier costs 0 extra" },
        { path: "", message: "bad" },
        { nope: true },
      ]),
    ).toEqual(["tiers: the standard tier costs 0 extra", "bad"]);
    expect(configIssues(undefined)).toEqual([]);
  });
});

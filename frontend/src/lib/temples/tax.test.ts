import { describe, expect, it } from "vitest";
import {
  gstBpsToPercent,
  gstPercentToBps,
  readTaxFields,
  RECEIPT_TAX_NOTE_MAX,
  textWithinLimit,
  withOptionalText,
} from "./tax";

describe("GST percentage <-> basis points", () => {
  it("converts a percentage to basis points and back", () => {
    expect(gstPercentToBps("18")).toBe(1800);
    expect(gstPercentToBps("12.5")).toBe(1250);
    expect(gstPercentToBps("0")).toBe(0);
    expect(gstPercentToBps(" 5 ")).toBe(500);
    expect(gstBpsToPercent(1800)).toBe("18");
    expect(gstBpsToPercent(1250)).toBe("12.5");
    expect(gstBpsToPercent(0)).toBe("0");
  });
  it("refuses what the API would refuse: over 50 %, more than two decimals, junk", () => {
    expect(gstPercentToBps("50")).toBe(5000);
    expect(gstPercentToBps("50.01")).toBeNull();
    expect(gstPercentToBps("18.123")).toBeNull();
    for (const bad of ["", "-1", "abc", "1e2", "18%", "1,8"])
      expect(gstPercentToBps(bad), bad).toBeNull();
  });
  it("shows a missing value as 0", () => {
    expect(gstBpsToPercent(undefined)).toBe("0");
  });
});

describe("optional text keys", () => {
  it("sets the trimmed text, and REMOVES the key when it is blank (never an empty string)", () => {
    const data = { feeBps: 500, receiptTaxNote: "old" };
    expect(withOptionalText(data, "receiptTaxNote", "  New wording  ")).toEqual({
      feeBps: 500,
      receiptTaxNote: "New wording",
    });
    const cleared = withOptionalText(data, "receiptTaxNote", "   ");
    expect(cleared).toEqual({ feeBps: 500 });
    expect("receiptTaxNote" in cleared).toBe(false);
    expect("taxNotes" in withOptionalText({}, "taxNotes", "")).toBe(false);
  });
  it("reads an older version without the new fields as empty", () => {
    expect(readTaxFields({ gstOnFeeBps: 1800, feeBps: 500 })).toEqual({
      gstPercent: "18",
      receiptTaxNote: "",
      taxNotes: "",
    });
    expect(readTaxFields({ receiptTaxNote: 5, taxNotes: null })).toMatchObject({
      receiptTaxNote: "",
      taxNotes: "",
    });
  });
  it("knows the limits", () => {
    expect(RECEIPT_TAX_NOTE_MAX).toBe(600);
    expect(textWithinLimit("a".repeat(600), 600)).toBe(true);
    expect(textWithinLimit("a".repeat(601), 600)).toBe(false);
    expect(textWithinLimit("  " + "a".repeat(600) + "  ", 600)).toBe(true);
  });
});

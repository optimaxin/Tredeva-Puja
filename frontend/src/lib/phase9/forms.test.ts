import { describe, expect, it } from "vitest";
import {
  bpsToPercentText,
  paiseToRupeeText,
  parseIntIn,
  parsePercentToBps,
  parseRupeesAllowZero,
} from "./forms";

describe("rupee input", () => {
  it("parses to integer paise, zero allowed, at most two decimals", () => {
    expect(parseRupeesAllowZero("0", 1_000)).toBe(0);
    expect(parseRupeesAllowZero("100", 100_000)).toBe(10_000);
    expect(parseRupeesAllowZero("1,200.5", 1_000_000)).toBe(120_050);
    expect(parseRupeesAllowZero("0.07", 1_000)).toBe(7);
    expect(parseRupeesAllowZero("1.234", 1_000_000)).toBeNull();
    expect(parseRupeesAllowZero("-5", 1_000_000)).toBeNull();
    expect(parseRupeesAllowZero("", 1_000_000)).toBeNull();
    expect(parseRupeesAllowZero("11", 1_000)).toBeNull(); // above the cap
  });
  it("round-trips through the text", () => {
    for (const p of [0, 7, 100, 10_000, 120_050, 499_950]) {
      expect(parseRupeesAllowZero(paiseToRupeeText(p), 10_000_000)).toBe(p);
    }
    expect(paiseToRupeeText(49_950)).toBe("499.50");
  });
});

describe("percent input", () => {
  it("maps to basis points", () => {
    expect(parsePercentToBps("75")).toBe(7500);
    expect(parsePercentToBps("62.5")).toBe(6250);
    expect(parsePercentToBps("100")).toBe(10_000);
    expect(parsePercentToBps("100.01")).toBeNull();
    expect(parsePercentToBps("abc")).toBeNull();
    expect(bpsToPercentText(7500)).toBe("75");
    expect(bpsToPercentText(6250)).toBe("62.5");
    expect(bpsToPercentText(6205)).toBe("62.05");
  });
});

describe("parseIntIn", () => {
  it("bounds a whole number", () => {
    expect(parseIntIn("48", 0, 720)).toBe(48);
    expect(parseIntIn("721", 0, 720)).toBeNull();
    expect(parseIntIn("-1", 0, 720)).toBeNull();
    expect(parseIntIn("4.5", 0, 720)).toBeNull();
  });
});

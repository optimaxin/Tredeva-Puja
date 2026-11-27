import { describe, expect, it } from "vitest";
import { formatBps, formatMoney, groupIndian, parseRupeesToPaise } from "./money";

describe("groupIndian", () => {
  it("groups the last three digits, then pairs", () => {
    expect(groupIndian("0")).toBe("0");
    expect(groupIndian("999")).toBe("999");
    expect(groupIndian("1000")).toBe("1,000");
    expect(groupIndian("12345")).toBe("12,345");
    expect(groupIndian("123456")).toBe("1,23,456");
    expect(groupIndian("12345678")).toBe("1,23,45,678");
  });
});

describe("formatMoney", () => {
  it("shows whole rupees without a fraction", () => {
    expect(formatMoney(0)).toBe("₹0");
    expect(formatMoney(249900)).toBe("₹2,499");
    expect(formatMoney(100)).toBe("₹1");
  });

  it("keeps paise when there are any, padded to two digits", () => {
    expect(formatMoney(249950)).toBe("₹2,499.50");
    expect(formatMoney(5)).toBe("₹0.05");
    expect(formatMoney(100001)).toBe("₹1,000.01");
  });

  it("uses Indian grouping for lakhs and crores", () => {
    expect(formatMoney(12345600)).toBe("₹1,23,456");
    expect(formatMoney(1234567800)).toBe("₹1,23,45,678");
  });

  it("handles negatives and non-finite values safely", () => {
    expect(formatMoney(-50000)).toBe("-₹500");
    expect(formatMoney(Number.NaN)).toBe("₹0");
  });

  it("rounds a stray fractional paisa instead of printing it", () => {
    expect(formatMoney(100.4)).toBe("₹1");
  });
});

describe("formatBps", () => {
  it("shows basis points as a percent", () => {
    expect(formatBps(10000)).toBe("100%");
    expect(formatBps(1800)).toBe("18%");
    expect(formatBps(1850)).toBe("18.5%");
    expect(formatBps(0)).toBe("0%");
  });
});

describe("parseRupeesToPaise", () => {
  it("turns rupees with up to two decimals into integer paise", () => {
    expect(parseRupeesToPaise("500")).toBe(50000);
    expect(parseRupeesToPaise(" 499.5 ")).toBe(49950);
    expect(parseRupeesToPaise("0.05")).toBe(5);
    expect(parseRupeesToPaise("1,200.25")).toBe(120025);
  });

  it("rejects zero, negatives, junk, three decimals and amounts above the cap", () => {
    for (const bad of ["", "0", "0.00", "-5", "abc", "1.234", "1.", ".5", "1e3"]) {
      expect(parseRupeesToPaise(bad)).toBeNull();
    }
    expect(parseRupeesToPaise("1000000")).toBe(100_000_000);
    expect(parseRupeesToPaise("1000000.01")).toBeNull();
    expect(parseRupeesToPaise("600", 50000)).toBeNull();
    expect(parseRupeesToPaise("500", 50000)).toBe(50000);
  });
});

import { describe, expect, it } from "vitest";
import { formatBps, formatCount, formatMoney, groupIndian, parseRupeesToPaise } from "./money";

describe("money", () => {
  it("groups digits the Indian way", () => {
    expect(groupIndian("999")).toBe("999");
    expect(groupIndian("1234")).toBe("1,234");
    expect(groupIndian("1234567")).toBe("12,34,567");
    expect(groupIndian("123456789")).toBe("12,34,56,789");
  });
  it("formats paise as rupees", () => {
    expect(formatMoney(0)).toBe("₹0");
    expect(formatMoney(150000)).toBe("₹1,500");
    expect(formatMoney(25150)).toBe("₹251.50");
    expect(formatMoney(-5000)).toBe("-₹50");
    expect(formatMoney(Number.NaN)).toBe("₹0");
  });
  it("formats counts and basis points", () => {
    expect(formatCount(1234567)).toBe("12,34,567");
    expect(formatBps(10000)).toBe("100%");
    expect(formatBps(1850)).toBe("18.5%");
  });
  it("parses rupees without floating point", () => {
    expect(parseRupeesToPaise("500")).toBe(50000);
    expect(parseRupeesToPaise("499.5")).toBe(49950);
    expect(parseRupeesToPaise("1,200")).toBe(120000);
    expect(parseRupeesToPaise("0")).toBeNull();
    expect(parseRupeesToPaise("1.234")).toBeNull();
    expect(parseRupeesToPaise("abc")).toBeNull();
    expect(parseRupeesToPaise("1000001")).toBeNull();
  });
});

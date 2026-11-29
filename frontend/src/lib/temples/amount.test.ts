import { describe, expect, it } from "vitest";
import { checkCustomAmount, isConsistentQuote, offeringAmount } from "./amount";
import type { Offering } from "./types";

const limits = { minPaise: 10_100, maxPaise: 500_000 }; // ₹101 to ₹5,000

describe("checkCustomAmount", () => {
  it("accepts rupees inside the limits (inclusive) and returns integer paise", () => {
    expect(checkCustomAmount("101", limits)).toEqual({ ok: true, paise: 10_100 });
    expect(checkCustomAmount("5000", limits)).toEqual({ ok: true, paise: 500_000 });
    expect(checkCustomAmount("1,100", limits)).toEqual({ ok: true, paise: 110_000 });
    expect(checkCustomAmount(" 251.50 ", limits)).toEqual({ ok: true, paise: 25_150 });
  });

  it("explains too small, too large, empty and malformed amounts", () => {
    expect(checkCustomAmount("100.99", limits)).toEqual({ ok: false, problem: "below" });
    expect(checkCustomAmount("5000.01", limits)).toEqual({ ok: false, problem: "above" });
    expect(checkCustomAmount("", limits)).toEqual({ ok: false, problem: "empty" });
    expect(checkCustomAmount("   ", limits)).toEqual({ ok: false, problem: "empty" });
    for (const bad of ["abc", "-5", "1.234", "1e3", "₹500", "0", "5,0,0.", "10 0"]) {
      expect(checkCustomAmount(bad, limits), bad).toEqual({
        ok: false,
        problem: "format",
      });
    }
  });
});

describe("offeringAmount", () => {
  const base = {
    id: "o1",
    slug: "x",
    name: "x",
    nameHi: null,
    description: null,
    descriptionHi: null,
    sort: 0,
    ...limits,
  };
  it("uses a fixed offering's amount and ignores typed text", () => {
    const fixed: Offering = { ...base, amountPaise: 25_100 };
    expect(offeringAmount(fixed, "")).toBe(25_100);
    expect(offeringAmount(fixed, "99999")).toBe(25_100);
  });
  it("uses a custom amount only when it is valid", () => {
    const custom: Offering = { ...base, amountPaise: null };
    expect(offeringAmount(custom, "501")).toBe(50_100);
    expect(offeringAmount(custom, "1")).toBeNull();
    expect(offeringAmount(custom, "")).toBeNull();
  });
});

describe("isConsistentQuote", () => {
  it("is true only when the total is exactly offering + fee", () => {
    expect(
      isConsistentQuote({ offeringPaise: 50_100, feePaise: 2_500, totalPaise: 52_600 }),
    ).toBe(true);
    expect(
      isConsistentQuote({ offeringPaise: 50_100, feePaise: 2_500, totalPaise: 52_601 }),
    ).toBe(false);
    expect(
      isConsistentQuote({ offeringPaise: 50_100, feePaise: 0, totalPaise: 50_100 }),
    ).toBe(true);
  });
  it("rejects fractions, negatives and an empty offering", () => {
    expect(
      isConsistentQuote({ offeringPaise: 100.5, feePaise: 0, totalPaise: 100.5 }),
    ).toBe(false);
    expect(isConsistentQuote({ offeringPaise: 100, feePaise: -1, totalPaise: 99 })).toBe(
      false,
    );
    expect(isConsistentQuote({ offeringPaise: 0, feePaise: 100, totalPaise: 100 })).toBe(
      false,
    );
  });
});

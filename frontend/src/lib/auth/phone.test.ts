import { describe, expect, it } from "vitest";
import { maskPhone, normalizePhone } from "./phone";

const ok = (input: string) => {
  const r = normalizePhone(input);
  return r.ok ? r.e164 : r.reason;
};

describe("normalizePhone", () => {
  it("defaults a 10-digit Indian mobile to +91", () => {
    expect(ok("9876543210")).toBe("+919876543210");
    expect(ok("98765 43210")).toBe("+919876543210");
    expect(ok("98765-43210")).toBe("+919876543210");
    expect(ok(" (98765) 43210 ")).toBe("+919876543210");
  });

  it("accepts the trunk 0 prefix and a bare 91 country code", () => {
    expect(ok("09876543210")).toBe("+919876543210");
    expect(ok("919876543210")).toBe("+919876543210");
  });

  it("accepts +91 and 0091 forms", () => {
    expect(ok("+91 98765 43210")).toBe("+919876543210");
    expect(ok("+919876543210")).toBe("+919876543210");
    expect(ok("0091 9876543210")).toBe("+919876543210");
  });

  it("accepts other countries written in E.164 style", () => {
    expect(ok("+1 (415) 555-2671")).toBe("+14155552671");
    expect(ok("+44 7911 123456")).toBe("+447911123456");
    expect(ok("0044 7911 123456")).toBe("+447911123456");
  });

  it("reports empty input separately from invalid input", () => {
    expect(ok("")).toBe("empty");
    expect(ok("   ")).toBe("empty");
  });

  it("rejects Indian numbers that are not valid mobiles", () => {
    expect(ok("12345 67890")).toBe("invalid"); // must start 6-9
    expect(ok("98765 4321")).toBe("invalid"); // 9 digits
    expect(ok("98765 432101")).toBe("invalid"); // 11 digits without trunk 0
    expect(ok("+91 12345 67890")).toBe("invalid");
  });

  it("rejects letters, stray plus signs and out-of-range lengths", () => {
    expect(ok("98765abcde")).toBe("invalid");
    expect(ok("98765+43210")).toBe("invalid");
    expect(ok("+")).toBe("invalid");
    expect(ok("+1234")).toBe("invalid");
    expect(ok("+1234567890123456")).toBe("invalid"); // 16 digits
    expect(ok("+0123456789")).toBe("invalid"); // country code cannot start with 0
  });

  it("always returns strict E.164", () => {
    for (const input of ["9876543210", "+14155552671", "0091 98765 43210"]) {
      const r = normalizePhone(input);
      expect(r.ok && /^\+[1-9]\d{6,14}$/.test(r.e164)).toBe(true);
    }
  });
});

describe("maskPhone", () => {
  it("masks the middle of Indian numbers and other numbers", () => {
    expect(maskPhone("+919876543210")).toBe("+91 98••• ••210");
    expect(maskPhone("+14155552671")).toBe("+14••••••671");
  });
});

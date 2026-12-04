import { describe, expect, it } from "vitest";
import { dictionaries, translate } from "./strings-data";

describe("pandit strings", () => {
  it("hi and en have the same keys, none empty", () => {
    expect(Object.keys(dictionaries.hi).sort()).toEqual(Object.keys(dictionaries.en).sort());
    for (const lang of ["hi", "en"] as const)
      for (const [k, v] of Object.entries(dictionaries[lang])) expect(v.trim(), `${lang}.${k}`).not.toBe("");
  });
  it("placeholders match between languages", () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(dictionaries.en) as (keyof typeof dictionaries.en)[])
      expect(vars(dictionaries.hi[k]), k).toBe(vars(dictionaries.en[k]));
  });
  it("interpolates", () => {
    expect(translate("en", "otpAttemptsLeft", { n: 2 })).toBe("Attempts left: 2");
    expect(translate("hi", "otpAttemptsLeft", { n: 2 })).toContain("2");
  });
  it("Hindi strings contain Devanagari", () => {
    const latinOnly = Object.entries(dictionaries.hi).filter(([, v]) => !/[ऀ-ॿ]/.test(v)).map(([k]) => k);
    // brand-like labels that are intentionally Latin
    expect(latinOnly.sort()).toEqual(["utr", "version"].filter((k) => latinOnly.includes(k)).sort());
  });
});

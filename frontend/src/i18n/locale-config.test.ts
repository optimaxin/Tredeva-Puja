import { describe, expect, it } from "vitest";
import {
  ALL_LOCALE_CODES,
  LOCALE_CONFIGS,
  getLocaleConfig,
  parseEnabledLocales,
} from "./locale-config";
import { mergeMessages } from "./messages";
import { pickText } from "@/lib/catalog/format";
import en from "../../messages/en.json";

const REGIONAL = ["mr", "gu", "bn", "ta", "te"] as const;
const flatten = (o: Record<string, unknown>, p = ""): Record<string, string> =>
  Object.entries(o).reduce<Record<string, string>>((acc, [k, v]) => {
    if (v && typeof v === "object")
      Object.assign(acc, flatten(v as Record<string, unknown>, `${p}${k}.`));
    else acc[`${p}${k}`] = String(v);
    return acc;
  }, {});

describe("parseEnabledLocales (NEXT_PUBLIC_ENABLED_LOCALES)", () => {
  it("defaults to en,hi so nothing unreviewed ships", () => {
    expect(parseEnabledLocales(undefined)).toEqual(["en", "hi"]);
    expect(parseEnabledLocales("")).toEqual(["en", "hi"]);
    expect(parseEnabledLocales("  ")).toEqual(["en", "hi"]);
  });
  it("enables only what is listed, always keeps English, ignores unknown codes and duplicates", () => {
    expect(parseEnabledLocales("hi,mr")).toEqual(["en", "hi", "mr"]);
    expect(parseEnabledLocales("te, TA ,te,fr,xx")).toEqual(["en", "ta", "te"]);
    expect(parseEnabledLocales("fr")).toEqual(["en"]);
  });
  it("keeps registry order regardless of env order", () => {
    expect(parseEnabledLocales("te,hi,mr,bn")).toEqual(["en", "hi", "mr", "bn", "te"]);
  });
});

describe("locale registry", () => {
  it("knows the five regional languages with their scripts and a native name", () => {
    expect(ALL_LOCALE_CODES).toEqual(["en", "hi", "mr", "gu", "bn", "ta", "te"]);
    expect(getLocaleConfig("te")).toMatchObject({
      script: "Telugu",
      intl: "te-IN",
      complete: false,
    });
    expect(getLocaleConfig("fr").code).toBe("en");
    expect(LOCALE_CONFIGS.every((l) => l.nativeName.length > 0)).toBe(true);
  });
  it("has a plural rule for every language", () => {
    for (const l of LOCALE_CONFIGS) {
      expect(new Intl.PluralRules(l.intl).resolvedOptions().pluralCategories).toContain(
        "other",
      );
    }
  });
});

describe("mergeMessages", () => {
  it("overlays later trees on earlier ones without losing siblings", () => {
    const merged = mergeMessages({ a: { x: "1", y: "2" }, b: "B" }, { a: { y: "Y" } });
    expect(merged).toEqual({ a: { x: "1", y: "Y" }, b: "B" });
  });
  it("never lets an empty string hide a fallback", () => {
    expect(mergeMessages({ a: "en" }, { a: "  " })).toEqual({ a: "en" });
  });
});

describe("pickText content fallback", () => {
  it("prefers Hindi for hi and mr, English for gu/bn/ta/te", () => {
    expect(pickText("EN", "HI", "hi")).toBe("HI");
    expect(pickText("EN", "HI", "mr")).toBe("HI");
    for (const l of ["gu", "bn", "ta", "te", "en"])
      expect(pickText("EN", "HI", l)).toBe("EN");
  });
  it("falls back to the other language when one is missing", () => {
    expect(pickText("EN", "", "te")).toBe("EN");
    expect(pickText("", "HI", "te")).toBe("HI");
    expect(pickText(null, null, "mr")).toBe("");
  });
});

describe("regional catalogues (model-drafted subsets)", () => {
  const enFlat = flatten(en as Record<string, unknown>);
  for (const code of REGIONAL) {
    it(`${code}: only English keys, non-empty, same placeholders, native script`, async () => {
      const cat = flatten((await import(`../../messages/${code}.json`)).default);
      const script = new RegExp(`\\p{Script=${getLocaleConfig(code).script}}`, "u");
      expect(Object.keys(cat).length).toBeGreaterThan(50);
      for (const [k, v] of Object.entries(cat)) {
        expect(enFlat[k], `${code}:${k} must exist in en`).toBeDefined();
        expect(v.trim(), k).not.toBe("");
        expect((v.match(/\{\w+\}/g) ?? []).sort(), k).toEqual(
          (enFlat[k]!.match(/\{\w+\}/g) ?? []).sort(),
        );
        expect(v, `${code}:${k} straight quotes / three dots`).not.toMatch(/["']|\.\.\./);
        if (k !== "footer.copyright")
          expect(script.test(v), `${code}:${k} has no ${code} script`).toBe(true);
      }
    });
  }
});

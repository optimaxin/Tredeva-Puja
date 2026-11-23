import { describe, expect, it } from "vitest";
import {
  alternateLanguages,
  defaultLocale,
  getLocaleOptions,
  isLocale,
  resolveLocale,
  splitLocalePath,
  switchLocalePath,
} from "./locales";
import en from "../../messages/en.json";
import hi from "../../messages/hi.json";

describe("locale helpers", () => {
  it("defaults to English", () => {
    expect(defaultLocale).toBe("en");
  });

  it("isLocale accepts only supported locales", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale(42)).toBe(false);
  });

  it("resolveLocale normalises regional tags and falls back to the default", () => {
    expect(resolveLocale("hi-IN")).toBe("hi");
    expect(resolveLocale("EN_us")).toBe("en");
    expect(resolveLocale("fr")).toBe("en");
    expect(resolveLocale("")).toBe("en");
    expect(resolveLocale(null)).toBe("en");
    expect(resolveLocale(undefined)).toBe("en");
  });

  it("splitLocalePath separates the locale prefix", () => {
    expect(splitLocalePath("/hi/admin")).toEqual({ locale: "hi", rest: "/admin" });
    expect(splitLocalePath("/en")).toEqual({ locale: "en", rest: "/" });
    expect(splitLocalePath("/pandit")).toEqual({ locale: null, rest: "/pandit" });
    expect(splitLocalePath("/english")).toEqual({ locale: null, rest: "/english" });
  });

  describe("switchLocalePath", () => {
    it("swaps the locale prefix and keeps the rest of the path", () => {
      expect(switchLocalePath("/en/pandit", "hi")).toBe("/hi/pandit");
      expect(switchLocalePath("/hi/temple-portal", "en")).toBe("/en/temple-portal");
    });
    it("adds a prefix to unprefixed paths", () => {
      expect(switchLocalePath("/pandit", "hi")).toBe("/hi/pandit");
      expect(switchLocalePath("/", "hi")).toBe("/hi");
    });
    it("handles the locale root and trailing slashes", () => {
      expect(switchLocalePath("/hi", "en")).toBe("/en");
      expect(switchLocalePath("/hi/", "en")).toBe("/en");
      expect(switchLocalePath("/en/admin/", "hi")).toBe("/hi/admin");
    });
    it("is a no-op when switching to the current locale", () => {
      expect(switchLocalePath("/en/pandit", "en")).toBe("/en/pandit");
    });
  });

  it("getLocaleOptions flags only the current locale and uses native names", () => {
    const options = getLocaleOptions("hi");
    expect(options.map((o) => o.locale)).toEqual(["en", "hi"]);
    expect(options.filter((o) => o.active).map((o) => o.locale)).toEqual(["hi"]);
    expect(options.find((o) => o.locale === "hi")?.label).toBe("हिन्दी");
    expect(options.find((o) => o.locale === "en")?.label).toBe("English");
  });

  it("alternateLanguages builds hreflang targets for every locale", () => {
    expect(alternateLanguages("/")).toEqual({ en: "/en", hi: "/hi" });
    expect(alternateLanguages("/pandit")).toEqual({ en: "/en/pandit", hi: "/hi/pandit" });
  });
});

describe("message catalogues", () => {
  const flatten = (obj: Record<string, unknown>, prefix = ""): string[] =>
    Object.entries(obj).flatMap(([k, v]) =>
      v && typeof v === "object"
        ? flatten(v as Record<string, unknown>, `${prefix}${k}.`)
        : [`${prefix}${k}`],
    );

  it("en and hi have exactly the same keys", () => {
    expect(flatten(hi).sort()).toEqual(flatten(en).sort());
  });

  it("no Hindi value is empty", () => {
    const values = (obj: Record<string, unknown>): string[] =>
      Object.values(obj).flatMap((v) =>
        v && typeof v === "object" ? values(v as Record<string, unknown>) : [String(v)],
      );
    expect(values(hi).every((v) => v.trim().length > 0)).toBe(true);
  });

  it("no value contains straight quotes or three dots (typographic punctuation only)", () => {
    const values = (obj: Record<string, unknown>): string[] =>
      Object.values(obj).flatMap((v) =>
        v && typeof v === "object" ? values(v as Record<string, unknown>) : [String(v)],
      );
    for (const msgs of [en, hi]) {
      for (const v of values(msgs)) {
        expect(v).not.toMatch(/["']|\.\.\./);
      }
    }
  });

  it("every ICU placeholder in en also exists in hi", () => {
    const entries = (obj: Record<string, unknown>, prefix = ""): [string, string][] =>
      Object.entries(obj).flatMap(([k, v]) =>
        v && typeof v === "object"
          ? entries(v as Record<string, unknown>, `${prefix}${k}.`)
          : [[`${prefix}${k}`, String(v)] as [string, string]],
      );
    const hiMap = new Map(entries(hi));
    for (const [key, value] of entries(en)) {
      const params = (value.match(/\{(\w+)\}/g) ?? []).sort();
      const hiParams = ((hiMap.get(key) ?? "").match(/\{(\w+)\}/g) ?? []).sort();
      expect(hiParams, key).toEqual(params);
    }
  });
});

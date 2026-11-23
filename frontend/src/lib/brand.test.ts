import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import hi from "../../messages/hi.json";
import { BRAND_NAME, splitBrandName } from "./brand";
import { SITE_NAME } from "./site";

const strings = (obj: Record<string, unknown>): string[] =>
  Object.values(obj).flatMap((v) =>
    v && typeof v === "object" ? strings(v as Record<string, unknown>) : [String(v)],
  );

describe("brand name", () => {
  it("is centralised: SITE_NAME comes from BRAND_NAME", () => {
    expect(SITE_NAME).toBe(BRAND_NAME);
  });

  it("splits into lead + accent for the wordmark", () => {
    expect(splitBrandName("Tredeva Puja")).toEqual({ lead: "Tredeva", accent: "Puja" });
    expect(splitBrandName("Solo")).toEqual({ lead: "Solo", accent: "" });
  });

  // If BRAND_NAME changes, this lists every message still using the old spelling.
  it.each([
    ["en", en],
    ["hi", hi],
  ] as const)(
    "every %s message that mentions the brand spells it as BRAND_NAME",
    (_l, msgs) => {
      const stale = strings(msgs).filter((s) => {
        const m = s.match(/tr[ei]deva\s+puja/gi);
        return m?.some((x) => x !== BRAND_NAME) ?? false;
      });
      expect(stale).toEqual([]);
    },
  );

  it("siteName message matches", () => {
    expect(en.meta.siteName).toBe(BRAND_NAME);
    expect(hi.meta.siteName).toBe(BRAND_NAME);
  });
});

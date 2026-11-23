import { describe, expect, it } from "vitest";
import {
  samplePandits,
  samplePujas,
  sampleReviews,
  sampleTemples,
  similarPujas,
  type L,
} from "./pages";

const texts = (v: unknown): L[] => {
  if (Array.isArray(v)) return v.flatMap(texts);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.en === "string" && typeof o.hi === "string") return [o as L];
    return Object.values(o).flatMap(texts);
  }
  return [];
};

describe("sample page content", () => {
  it("every text has both a non-empty English and Hindi version", () => {
    for (const l of texts([samplePujas, samplePandits, sampleReviews, sampleTemples])) {
      expect(l.en.trim().length).toBeGreaterThan(0);
      expect(l.hi.trim().length).toBeGreaterThan(0);
      expect(l.hi).toMatch(/[ऀ-ॿ]|^[\w\s,.]+$/);
    }
  });

  it("uses no straight quotes or three dots", () => {
    for (const l of texts([samplePujas, sampleReviews, sampleTemples])) {
      expect(l.en + l.hi).not.toMatch(/["']|\.\.\./);
    }
  });

  it("each sample temple has chadava offerings and temple pujas", () => {
    for (const t of sampleTemples) {
      expect(t.offerings.length).toBeGreaterThan(0);
      expect(t.pujas.length).toBeGreaterThan(0);
      for (const p of t.pujas) expect(p.modes.length).toBeGreaterThan(0);
    }
  });

  it("slugs are unique and every reference resolves", () => {
    const slugs = samplePujas.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const p of samplePujas) {
      for (const id of p.panditIds)
        expect(samplePandits.some((x) => x.id === id)).toBe(true);
      for (const id of p.reviewIds)
        expect(sampleReviews.some((x) => x.id === id)).toBe(true);
      expect(similarPujas(p, 3)).toHaveLength(3);
      expect(similarPujas(p, 3).some((s) => s.slug === p.slug)).toBe(false);
    }
    for (const pd of samplePandits) {
      for (const s of pd.specialties) expect(slugs).toContain(s);
    }
  });
});

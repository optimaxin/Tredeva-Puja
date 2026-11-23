import { describe, expect, it } from "vitest";
import { DENSITY, generateStars, type StarDensity } from "./starfield-data";

const densities: StarDensity[] = ["hero", "section", "sparse"];

describe("generateStars", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    expect(generateStars("hero", 7)).toEqual(generateStars("hero", 7));
    expect(generateStars("hero", 7)).not.toEqual(generateStars("hero", 8));
  });

  it.each(densities)("%s: star and group counts match the density table", (d) => {
    const data = generateStars(d, 3);
    const stars = data.groups.flatMap((g) => g.stars);
    const { counts, groups } = DENSITY[d];
    expect(stars).toHaveLength(counts[0] + counts[1] + counts[2]);
    expect(data.total).toBe(stars.length);
    for (const layer of [0, 1, 2] as const) {
      const inLayer = data.groups.filter((g) => g.layer === layer);
      expect(inLayer).toHaveLength(groups[layer]);
      expect(inLayer.flatMap((g) => g.stars)).toHaveLength(counts[layer]);
    }
  });

  it("keeps the hero within the 90-star DOM budget and lighter densities lighter", () => {
    expect(generateStars("hero").total).toBeLessThanOrEqual(90);
    expect(generateStars("section").total).toBeLessThan(generateStars("hero").total);
    expect(generateStars("sparse").total).toBeLessThan(generateStars("section").total);
  });

  it.each(densities)("%s: positions, sizes and opacities are in range", (d) => {
    for (const seed of [1, 7, 99]) {
      for (const g of generateStars(d, seed).groups) {
        expect(g.dur).toBeGreaterThanOrEqual(3.4);
        expect(g.dur).toBeLessThanOrEqual(8.2);
        expect(g.delay).toBeLessThanOrEqual(0);
        expect([0, 1, 2]).toContain(g.variant);
        for (const s of g.stars) {
          expect(s.x).toBeGreaterThanOrEqual(5);
          expect(s.x).toBeLessThanOrEqual(95);
          expect(s.y).toBeGreaterThanOrEqual(5);
          expect(s.y).toBeLessThanOrEqual(95);
          expect([1, 2, 3]).toContain(s.size);
          expect(s.o).toBeGreaterThanOrEqual(0.45);
          expect(s.o).toBeLessThanOrEqual(0.95);
        }
      }
    }
  });

  it("near stars are never smaller than far stars on average, and half are mobile-hidden", () => {
    const stars = generateStars("hero", 5).groups;
    const avg = (layer: 0 | 1 | 2) => {
      const s = stars.filter((g) => g.layer === layer).flatMap((g) => g.stars);
      return s.reduce((a, b) => a + b.size, 0) / s.length;
    };
    expect(avg(2)).toBeGreaterThan(avg(0));
    const all = stars.flatMap((g) => g.stars);
    const lite = all.filter((s) => s.lite).length;
    expect(Math.abs(lite - all.length / 2)).toBeLessThanOrEqual(3);
  });

  it("only the hero gets a shooting star by default, and it can be forced", () => {
    expect(generateStars("hero").shooting).toHaveLength(1);
    expect(generateStars("section").shooting).toHaveLength(0);
    expect(generateStars("section", 7, true).shooting).toHaveLength(1);
    const [s] = generateStars("hero").shooting;
    expect(s.dur).toBeGreaterThanOrEqual(12);
    expect(s.dur).toBeLessThanOrEqual(20);
  });
});

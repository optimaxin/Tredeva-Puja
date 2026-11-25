import { SPECIALIZATIONS } from '../pandits/constants.js';
import { catalogNorm } from './text.js';
// @ts-expect-error plain .mjs data module without types
import { CATEGORIES, DEITIES, PUJAS } from '../../../scripts/catalog-seed-data.mjs';

type Seed = [
  string,
  string,
  string | null,
  string,
  string,
  string,
  string,
  string[],
  Record<string, number>,
];
const pujas = PUJAS as Seed[];
const slugRe = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const devanagari = /[ऀ-ॿ]/;

describe('catalog seed data', () => {
  it('has 20 pujas, all drawn from the Phase 3 specialization slugs, each once', () => {
    expect(pujas).toHaveLength(20);
    const slugs = pujas.map((p) => p[0]);
    expect(new Set(slugs).size).toBe(20);
    for (const s of slugs) expect(SPECIALIZATIONS as readonly string[]).toContain(s);
  });

  it('uses valid slugs and references only seeded categories and deities', () => {
    const cats = new Set((CATEGORIES as string[][]).map((c) => c[0]));
    const deities = new Set((DEITIES as string[][]).map((d) => d[0]));
    for (const [slug] of [...(CATEGORIES as string[][]), ...(DEITIES as string[][])]) {
      expect(slug).toMatch(slugRe);
    }
    for (const [slug, cat, deity] of pujas) {
      expect(slug).toMatch(slugRe);
      expect(cats.has(cat)).toBe(true);
      if (deity !== null) expect(deities.has(deity)).toBe(true);
    }
  });

  it('every puja has English and Devanagari names and descriptions', () => {
    for (const [slug, , , nameEn, nameHi, shortEn, shortHi] of pujas) {
      expect(nameEn.trim(), slug).not.toBe('');
      expect(devanagari.test(nameHi), `${slug} nameHi`).toBe(true);
      expect(shortEn.length, slug).toBeLessThanOrEqual(300);
      expect(devanagari.test(shortHi), `${slug} shortHi`).toBe(true);
      expect(shortHi.length, slug).toBeLessThanOrEqual(300);
    }
    for (const [, , nameHi] of [...(CATEGORIES as string[][]), ...(DEITIES as string[][])]) {
      expect(devanagari.test(nameHi ?? '')).toBe(true);
    }
  });

  it('aliases are within the API limits, unique after normalisation, and cover Latin and Devanagari', () => {
    for (const [slug, , , , , , , aliases] of pujas) {
      expect(aliases.length, slug).toBeLessThanOrEqual(30);
      const norms = aliases.map((a) => catalogNorm(a));
      expect(new Set(norms).size, `${slug} duplicate alias`).toBe(norms.length);
      for (const a of aliases) {
        expect(a.length).toBeLessThanOrEqual(80);
        expect(a).toBe(a.normalize('NFC').trim());
      }
      expect(
        aliases.some((a) => devanagari.test(a)),
        `${slug} has a Devanagari alias`,
      ).toBe(true);
      expect(
        aliases.some((a) => !devanagari.test(a)),
        `${slug} has a Latin alias`,
      ).toBe(true);
    }
  });

  it('modes are offline/online with sane durations and never carry a price', () => {
    for (const [slug, , , , , , , , modes] of pujas) {
      const entries = Object.entries(modes);
      expect(entries.length, slug).toBeGreaterThan(0);
      for (const [mode, minutes] of entries) {
        expect(['offline', 'online']).toContain(mode);
        expect(minutes).toBeGreaterThanOrEqual(15);
        expect(minutes).toBeLessThanOrEqual(1440);
      }
    }
  });
});

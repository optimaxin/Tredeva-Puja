import type { TempleSummary } from "./types";

/** The name for the locale, falling back to English when the Hindi one is empty. */
export const pickName = (en: string, hi: string | null | undefined, locale: string) =>
  locale === "hi" && hi ? hi : en;

export const templeName = (t: Pick<TempleSummary, "name" | "nameHi">, locale: string) =>
  pickName(t.name, t.nameHi, locale);

/** "varanasi" -> "Varanasi", "kashi-vishwanath" -> "Kashi Vishwanath". Only a fallback for unknown slugs. */
export function humanizeSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export interface TempleFilter {
  city: string;
  deity: string;
  q: string;
}

/** Client-side filter over the (cached) full list: city, deity slug and a name/city/description search. */
export function filterTemples<T extends TempleSummary>(
  items: readonly T[],
  f: TempleFilter,
): T[] {
  const q = f.q.trim().toLocaleLowerCase();
  return items.filter((t) => {
    if (f.city && t.city !== f.city) return false;
    if (f.deity && !t.deitySlugs.includes(f.deity)) return false;
    if (!q) return true;
    return [t.name, t.nameHi ?? "", t.city, t.state ?? "", t.description ?? ""]
      .join(" ")
      .toLocaleLowerCase()
      .includes(q);
  });
}

export const distinctCities = (items: readonly TempleSummary[]): string[] =>
  [...new Set(items.map((t) => t.city))].sort((a, b) => a.localeCompare(b));

export const distinctDeities = (items: readonly TempleSummary[]): string[] =>
  [...new Set(items.flatMap((t) => t.deitySlugs))].sort();

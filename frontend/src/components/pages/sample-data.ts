import { formatCount, formatRating, formatRupees, pick } from "./format";
import type { CatalogueItem } from "./puja-types";
import type { SamplePuja } from "@/content/sample/pages";

/** Localises one sample puja into the plain, serialisable card shape. Server-side only. */
export function toCatalogueItem(p: SamplePuja, locale: string): CatalogueItem {
  return {
    slug: p.slug,
    motif: p.motif,
    category: p.category,
    cities: p.cities,
    name: pick(p.name, locale),
    summary: pick(p.summary, locale),
    duration: pick(p.duration, locale),
    price: formatRupees(p.price, locale),
    rating: formatRating(p.rating, locale),
    reviewCount: formatCount(p.reviewCount, locale),
  };
}

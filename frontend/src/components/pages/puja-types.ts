/**
 * Light, data-free types and key lists shared by the content file and the (client-side)
 * catalogue, so the client bundle never imports the sample data itself.
 */
export type PujaCategory = "lifeEvent" | "deity" | "everyday";
export type PujaCity = "delhiNcr" | "mumbai" | "varanasi" | "bengaluru";
export type PujaMotif = "kalash" | "toran" | "agni" | "lotusSun" | "linga" | "navgraha";

export const CATEGORY_KEYS: readonly PujaCategory[] = ["lifeEvent", "deity", "everyday"];
export const CITY_KEYS: readonly PujaCity[] = [
  "delhiNcr",
  "mumbai",
  "varanasi",
  "bengaluru",
];

/** A puja card, already localised and formatted on the server. */
export interface CatalogueItem {
  slug: string;
  motif: PujaMotif;
  category: PujaCategory;
  cities: PujaCity[];
  name: string;
  summary: string;
  duration: string;
  price: string;
  rating: string;
  reviewCount: string;
}

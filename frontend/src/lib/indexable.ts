/**
 * Which public pages search engines may index, so the sitemap and each page's robots
 * metadata cannot disagree. Locale-free paths.
 *
 * - "/", "/about", "/chadava" and "/become-a-pandit" are principle and explainer pages.
 * - "/temples" (Temple Pujas) is noindex here: it is only indexable once real temples exist, which the page
 *   itself decides from the API; /temples/<slug> pages are added to the sitemap the same way.
 * - The puja catalog pages (/pujas and everything under it, /puja-category, /deity, /festivals) are real
 *   data from the API and are added to the sitemap dynamically (src/app/sitemap.ts) once published pujas
 *   exist. Their robots metadata comes from src/lib/catalog/metadata.ts.
 */
const PATHS = ["/", "/about", "/chadava", "/become-a-pandit"] as const;

export function indexablePaths(): string[] {
  return [...PATHS];
}

export function isIndexable(path: string): boolean {
  return indexablePaths().includes(path);
}

import { SHOW_SAMPLE_CONTENT } from "./sample-content";

/**
 * Which public pages search engines may index, so the sitemap and each page's robots
 * metadata cannot disagree. Locale-free paths.
 *
 * - "/" always.
 * - "/about" and "/chadava" are principle and explainer pages with no sample data, so they
 *   are indexable in production. Sample/staging builds (SHOW_SAMPLE_CONTENT) can render
 *   invented content on them, so those builds stay out of search results.
 * - "/become-a-pandit" (the hiring landing page) is a plain explainer with no sample data,
 *   so it follows the same rule. Its /apply and /status pages are always noindex.
 * - "/temples" (Temple Pujas) is noindex here: it is only indexable once real temples exist, which the page
 *   itself decides from the API (never on a sample build); /temples/<slug> pages are added to the sitemap the same way.
 * - The puja catalog pages (/pujas and everything under it, /puja-category, /deity, /festivals) are real
 *   data from the API and are added to the sitemap dynamically (src/app/sitemap.ts) once published pujas
 *   exist. Their robots metadata comes from src/lib/catalog/metadata.ts (noindex on sample/staging builds).
 */
const ALWAYS = ["/"] as const;
const PRODUCTION_ONLY = ["/about", "/chadava", "/become-a-pandit"] as const;

export function indexablePaths(sample: boolean = SHOW_SAMPLE_CONTENT): string[] {
  return sample ? [...ALWAYS] : [...ALWAYS, ...PRODUCTION_ONLY];
}

export function isIndexable(
  path: string,
  sample: boolean = SHOW_SAMPLE_CONTENT,
): boolean {
  return indexablePaths(sample).includes(path);
}

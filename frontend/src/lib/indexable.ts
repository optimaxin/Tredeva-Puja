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
 * - "/pujas" and "/temples" (Temple Pujas) are launching-soon pages: noindex everywhere,
 *   hence never listed.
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

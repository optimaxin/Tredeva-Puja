export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageMime = (typeof IMAGE_MIME_TYPES)[number];
export const IMAGE_EXTENSION: Record<ImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Public catalog GETs: 5 minutes at the CDN, then stale for up to an hour while it revalidates. */
export const PUBLIC_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=3600';

export const MAX_ALIASES = 30;
export const MAX_MODES = 2;
export const MAX_PRICE_PAISE = 10_000_000;
export const RELATED_LIMIT = 4;
export const SEARCH_DEFAULT_LIMIT = 8;
export const SEARCH_MAX_LIMIT = 20;
export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 80;
/** A search hit below this score is dropped (pg_trgm similarity scale, plus bonuses). */
export const SEARCH_MIN_SCORE = 0.25;
export const PUBLIC_LIST_DEFAULT_LIMIT = 24;
export const PUBLIC_LIST_MAX_LIMIT = 100;

export type TaxonomyKind = 'categories' | 'deities';
export const IMAGE_KINDS = ['pujas', 'categories', 'deities', 'festivals'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/**
 * Text normalisation for catalog search. MUST behave like `catalog_norm()` / `catalog_compact()` in
 * infra/supabase/migrations/0009_catalog.sql (the DB test compares them): lower-case, ASCII punctuation
 * and whitespace become one space, trimmed. Devanagari is left untouched on purpose.
 */
const PUNCTUATION = /[\s\-_.,;:!?'"()/\\&]+/g;

export const catalogNorm = (value: string): string =>
  value.normalize('NFC').toLowerCase().replace(PUNCTUATION, ' ').trim();

export const catalogCompact = (value: string): string => catalogNorm(value).replaceAll(' ', '');

/** Escapes LIKE wildcards (backslash is Postgres' default escape character). */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Cleans a free-text alias the way the service stores it. */
export const cleanAlias = (value: string): string => value.normalize('NFC').trim();

import { SEARCH_MIN_SCORE } from '../constants.js';
import { escapeLike } from '../text.js';

/**
 * A TypeScript model of the ranking in DrizzleCatalogRepository.searchPublishedPujas (the SQL is the
 * truth; the real-DB test checks the same cases). Used by the in-memory repository so service and e2e tests
 * can assert typo tolerance, transliteration and Hindi matching without a database.
 */

const words = (s: string): string[] => s.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** pg_trgm trigrams: each word padded with two leading and one trailing space. */
export function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of words(s.toLowerCase())) {
    const padded = `  ${w} `;
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  }
  return out;
}

export function similarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

const like = (value: string, pattern: string): boolean => {
  // pattern uses % wildcards and backslash escapes only (what escapeLike produces)
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '\\') re += (pattern[++i] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else if (c === '%') re += '.*';
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 's').test(value);
};

/** Score of one text field (a name or an alias) against the query. */
export function fieldScore(fieldNorm: string, norm: string, compact: string): number {
  const nEsc = escapeLike(norm);
  const cEsc = escapeLike(compact);
  const fieldCompact = fieldNorm.replaceAll(' ', '');
  const sim = Math.max(similarity(fieldNorm, norm), similarity(fieldCompact, compact));
  const pre =
    like(fieldNorm, `${nEsc}%`) || like(fieldNorm, `% ${nEsc}%`) || like(fieldCompact, `${cEsc}%`);
  const con = like(fieldNorm, `%${nEsc}%`) || like(fieldCompact, `%${cEsc}%`);
  return sim + (pre ? 0.6 : 0) + (con ? 0.2 : 0);
}

export interface Scored {
  score: number;
  matchedAlias: string | null;
}

/**
 * @param names normalised names (en, hi)
 * @param aliases `{ alias, norm }` pairs
 * @param textMatch true when the query is a whole word of the names / short descriptions (the tsvector bonus)
 */
export function scorePuja(
  names: string[],
  aliases: { alias: string; norm: string }[],
  norm: string,
  compact: string,
  textMatch: boolean,
): Scored | null {
  const nameScore = Math.max(...names.map((n) => fieldScore(n, norm, compact)));
  let aliasScore = 0;
  let aliasHit: string | null = null;
  for (const a of aliases) {
    const s = fieldScore(a.norm, norm, compact);
    if (s > aliasScore || (s === aliasScore && aliasHit !== null && a.alias < aliasHit)) {
      aliasScore = s;
      aliasHit = a.alias;
    }
  }
  const best = Math.max(nameScore, aliasScore) + (textMatch ? 0.3 : 0);
  if (best < SEARCH_MIN_SCORE) return null;
  return { score: best, matchedAlias: aliasScore > nameScore ? aliasHit : null };
}

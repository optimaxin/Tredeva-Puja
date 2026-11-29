/**
 * Sankalp names (devotee or family names the offering or puja is made in). Chadawa (7a) takes ONE string of
 * at most 300 characters (`serializeNames`); the temple puja booking (7b) accepts an array or a string
 * (`serializeNameList` sends the array). This file is the only place that decides the wire shape.
 */
export const MAX_SANKALP_TEXT_LENGTH = 300;
export const MAX_SANKALP_NAMES = 10;
export const MAX_SANKALP_NAME_LENGTH = 80;

/** Trimmed, non-empty, de-duplicated (case-insensitive), capped. */
export function cleanNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, MAX_SANKALP_NAME_LENGTH);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length === MAX_SANKALP_NAMES) break;
  }
  return out;
}

/** The chadawa request field: names joined with ", ", cut at 300 characters; omitted when there are none. */
export function serializeNames(names: readonly string[]): string | undefined {
  const kept: string[] = [];
  let length = 0;
  for (const name of cleanNames(names)) {
    const next = length + (kept.length > 0 ? 2 : 0) + name.length;
    if (next > MAX_SANKALP_TEXT_LENGTH) break;
    kept.push(name);
    length = next;
  }
  return kept.length > 0 ? kept.join(", ") : undefined;
}

/** The temple puja booking request field (the API accepts an array or a string): omitted when there are no names. */
export function serializeNameList(names: readonly string[]): string[] | undefined {
  const clean = cleanNames(names);
  return clean.length > 0 ? clean : undefined;
}

/** Names from a response (an array, or one comma/newline separated string), for display. */
export function readNames(value: string[] | string | null | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? cleanNames(value) : cleanNames(value.split(/[,\n]/));
}

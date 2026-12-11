/** Library list filters -> API query. Ported from frontend/src/lib/library/filters.ts (no URL state on mobile). */
import { DIFFICULTIES, VIDEO_ACCESS, type Difficulty, type VideoAccess } from "./types-discover";

export type { Difficulty, VideoAccess };

export interface LibraryFilterState {
  q: string;
  deity: string;
  puja: string;
  festival: string;
  difficulty: Difficulty | "";
  access: VideoAccess | "";
}

export const EMPTY_FILTERS: LibraryFilterState = { q: "", deity: "", puja: "", festival: "", difficulty: "", access: "" };
const KEYS = ["q", "deity", "puja", "festival", "difficulty", "access"] as const;
export const LIBRARY_PAGE_SIZE = 24;
export const LIBRARY_SEARCH_MAX = 100;

/** Normalises loose input (e.g. a deep link) into a valid filter state. */
export function sanitizeFilters(raw: Partial<Record<keyof LibraryFilterState, string | undefined>>): LibraryFilterState {
  const get = (k: keyof LibraryFilterState) => (raw[k] ?? "").trim();
  const difficulty = get("difficulty");
  const access = get("access");
  return {
    q: get("q").slice(0, LIBRARY_SEARCH_MAX),
    deity: get("deity"),
    puja: get("puja"),
    festival: get("festival"),
    difficulty: (DIFFICULTIES as readonly string[]).includes(difficulty) ? (difficulty as Difficulty) : "",
    access: (VIDEO_ACCESS as readonly string[]).includes(access) ? (access as VideoAccess) : "",
  };
}

export const hasActiveFilters = (f: LibraryFilterState): boolean => KEYS.some((k) => f[k] !== "");
/** The filter badge count: every filter except the text search. */
export const activeFilterCount = (f: LibraryFilterState): number => KEYS.filter((k) => k !== "q" && f[k] !== "").length;

/** The API params (empty ones are dropped by `query()`). */
export function filtersToParams(f: LibraryFilterState, cursor?: string | null) {
  return {
    q: f.q.trim() || undefined,
    deity: f.deity || undefined,
    puja: f.puja || undefined,
    festival: f.festival || undefined,
    difficulty: f.difficulty || undefined,
    access: f.access || undefined,
    cursor: cursor ?? undefined,
    limit: LIBRARY_PAGE_SIZE,
  };
}

/**
 * Library list filters <-> API query <-> page URL. Pure. Slugs are used for deity/puja/festival
 * (ASSUMED: the contract lists the query names but not whether they take slugs or ids).
 */
import { DIFFICULTIES, VIDEO_ACCESS, type Difficulty, type VideoAccess } from "./types";

export interface LibraryFilters {
  q: string;
  deity: string;
  puja: string;
  festival: string;
  difficulty: Difficulty | "";
  access: VideoAccess | "";
}

export const EMPTY_FILTERS: LibraryFilters = {
  q: "",
  deity: "",
  puja: "",
  festival: "",
  difficulty: "",
  access: "",
};

const KEYS = ["q", "deity", "puja", "festival", "difficulty", "access"] as const;

export function parseFilters(search: string): LibraryFilters {
  const p = new URLSearchParams(search);
  const get = (k: string) => (p.get(k) ?? "").trim();
  const difficulty = get("difficulty");
  const access = get("access");
  return {
    q: get("q").slice(0, 100),
    deity: get("deity"),
    puja: get("puja"),
    festival: get("festival"),
    difficulty: (DIFFICULTIES as readonly string[]).includes(difficulty)
      ? (difficulty as Difficulty)
      : "",
    access: (VIDEO_ACCESS as readonly string[]).includes(access)
      ? (access as VideoAccess)
      : "",
  };
}

/** `?q=...` for the page URL ("" when no filter is set). */
export function filtersToSearch(f: LibraryFilters): string {
  const p = new URLSearchParams();
  for (const k of KEYS) if (f[k]) p.set(k, f[k]);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const hasActiveFilters = (f: LibraryFilters): boolean =>
  KEYS.some((k) => f[k] !== "");

export const activeFilterCount = (f: LibraryFilters): number =>
  KEYS.filter((k) => k !== "q" && f[k] !== "").length;

/** The API params (empty ones are dropped by `query()`). */
export function filtersToParams(f: LibraryFilters, cursor?: string | null) {
  return {
    q: f.q.trim() || undefined,
    deity: f.deity || undefined,
    puja: f.puja || undefined,
    festival: f.festival || undefined,
    difficulty: f.difficulty || undefined,
    access: f.access || undefined,
    cursor: cursor ?? undefined,
    limit: 24,
  };
}

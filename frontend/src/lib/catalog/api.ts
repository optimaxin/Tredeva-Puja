import { getApiBaseUrl } from "@/lib/api/client";
import type {
  CategorySummary,
  DeitySummary,
  Festival,
  FestivalSummary,
  PujaDetail,
  PujaListPage,
  SlugEntry,
} from "./types";

/** ISR window for every public catalog read. Matches the API's `s-maxage`. */
export const CATALOG_REVALIDATE = 300;

/** Server-side base URL: an internal address when set (container to container), else the public one. */
function baseUrl(): string {
  const internal = process.env.API_URL?.trim();
  return internal ? internal.replace(/\/+$/, "") : getApiBaseUrl();
}

export type Fetched<T> =
  { status: "ok"; data: T } | { status: "notfound" } | { status: "unavailable" };

async function get<T>(path: string): Promise<Fetched<T>> {
  try {
    const res = await fetch(`${baseUrl()}/api/v1${path}`, {
      next: { revalidate: CATALOG_REVALIDATE, tags: ["catalog"] },
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });
    if (res.status === 404) return { status: "notfound" };
    if (!res.ok) return { status: "unavailable" };
    return { status: "ok", data: (await res.json()) as T };
  } catch {
    return { status: "unavailable" };
  }
}

/** A list read that degrades to "nothing yet" when the API is unreachable. */
async function list<T>(path: string, empty: T): Promise<T> {
  const r = await get<T>(path);
  return r.status === "ok" ? r.data : empty;
}

export const getCategories = () =>
  list<{ items: CategorySummary[] }>("/catalog/categories", { items: [] });
export const getDeities = () =>
  list<{ items: DeitySummary[] }>("/catalog/deities", { items: [] });
export const getFestivals = () =>
  list<{ items: FestivalSummary[] }>("/catalog/festivals", { items: [] });
export const getFestival = (slug: string) =>
  get<Festival>(`/catalog/festivals/${encodeURIComponent(slug)}`);

export interface PujaFilter {
  category?: string;
  deity?: string;
  mode?: "offline" | "online";
}

/** Every published puja matching the filter, following the cursor (the catalog is a few hundred rows). */
export async function getAllPujas(
  filter: PujaFilter = {},
): Promise<PujaListPage["items"]> {
  const items: PujaListPage["items"] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ limit: "50" });
    if (filter.category) q.set("category", filter.category);
    if (filter.deity) q.set("deity", filter.deity);
    if (filter.mode) q.set("mode", filter.mode);
    if (cursor) q.set("cursor", cursor);
    const r = await get<PujaListPage>(`/pujas?${q.toString()}`);
    if (r.status !== "ok") break;
    items.push(...r.data.items);
    cursor = r.data.nextCursor;
    if (!cursor) break;
  }
  return items;
}

export const getPujaSlugs = () =>
  list<{ items: SlugEntry[] }>("/pujas/slugs", { items: [] });

/** `{ redirectTo }` answers for a retired slug. */
export type PujaLookup = PujaDetail | { redirectTo: string };
export const getPuja = (slug: string) =>
  get<PujaLookup>(`/pujas/${encodeURIComponent(slug)}`);

export const isRedirect = (v: PujaLookup): v is { redirectTo: string } =>
  "redirectTo" in v;

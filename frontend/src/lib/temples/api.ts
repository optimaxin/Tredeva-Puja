import { getApiBaseUrl } from "@/lib/api/client";
import type { Fetched } from "@/lib/catalog/api";
import type {
  Offering,
  OfferingList,
  TempleDetail,
  TemplePage,
  TempleSummary,
} from "./types";

/** ISR window for the public temple reads (decision 13: cached 5 min, no private data). */
export const TEMPLES_REVALIDATE = 300;

function baseUrl(): string {
  const internal = process.env.API_URL?.trim();
  return internal ? internal.replace(/\/+$/, "") : getApiBaseUrl();
}

async function get<T>(path: string): Promise<Fetched<T>> {
  try {
    const res = await fetch(`${baseUrl()}/api/v1${path}`, {
      next: { revalidate: TEMPLES_REVALIDATE, tags: ["temples"] },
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

/**
 * Every bookable temple, following the cursor (a few dozen rows at launch). `unavailable` is NOT the
 * same as "no temples": only an answered, empty list is an honest empty state; an unreachable API
 * lets the page fall back (sample data in dev, the "coming soon" page otherwise).
 */
export async function getAllTemples(): Promise<Fetched<TempleSummary[]>> {
  const items: TempleSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const q: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const r = await get<TemplePage>(`/temples${q}`);
    if (r.status !== "ok")
      return page === 0 ? { status: r.status } : { status: "ok", data: items };
    items.push(...r.data.items);
    cursor = r.data.nextCursor;
    if (!cursor) break;
  }
  return { status: "ok", data: items };
}

export const getTemple = (slug: string) =>
  get<TempleDetail>(`/temples/${encodeURIComponent(slug)}`);

export async function getTempleOfferings(slug: string): Promise<Offering[]> {
  const r = await get<OfferingList>(`/temples/${encodeURIComponent(slug)}/offerings`);
  return r.status === "ok" ? r.data.items : [];
}

import { getApiBaseUrl } from "@/lib/api/client";
import type { Fetched } from "@/lib/catalog/api";
import type { RelatedAnswer, VideoDetail, VideoPage, VideoCard } from "./types";

/** ISR window for the public library reads (decision 16: metadata only, cached 5 min). */
export const LIBRARY_REVALIDATE = 300;

function baseUrl(): string {
  const internal = process.env.API_URL?.trim();
  return internal ? internal.replace(/\/+$/, "") : getApiBaseUrl();
}

async function get<T>(path: string): Promise<Fetched<T>> {
  try {
    const res = await fetch(`${baseUrl()}/api/v1${path}`, {
      next: { revalidate: LIBRARY_REVALIDATE, tags: ["library"] },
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

export const getVideo = (slug: string) =>
  get<VideoDetail>(`/library/videos/${encodeURIComponent(slug)}`);

/** The first page of the public list (used by the page shell; the browser refetches on filter changes). */
export const getFirstVideoPage = (limit = 24) =>
  get<VideoPage>(`/library/videos?limit=${limit}`);

/** Every published video, following the cursor (sitemap). `unavailable` is not "none". */
export async function getAllVideos(): Promise<Fetched<VideoCard[]>> {
  const items: VideoCard[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page++) {
    const q: string = `?limit=24${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r = await get<VideoPage>(`/library/videos${q}`);
    if (r.status !== "ok")
      return page === 0 ? { status: r.status } : { status: "ok", data: items };
    items.push(...r.data.items);
    cursor = r.data.nextCursor;
    if (!cursor) break;
  }
  return { status: "ok", data: items };
}

export const getRelatedServer = (slug: string) =>
  get<RelatedAnswer>(`/library/videos/${encodeURIComponent(slug)}/related`);

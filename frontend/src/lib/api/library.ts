/**
 * Library API (Phase 8b, docs/PHASE8_CONTRACT.md "Endpoints > Library"). Public reads work without
 * a token; playback, progress and bookmarks need sign-in for premium videos. Shapes are in
 * lib/library/types.ts (some are ASSUMED until slice 8b lands).
 */
import type {
  BookmarkList,
  Bookmark,
  ContinueList,
  PlaybackAnswer,
  Progress,
  RelatedAnswer,
  VideoDetail,
  VideoPage,
} from "@/lib/library/types";
import { createSender, enc, query, type ApiOptions } from "./send";

export function createLibraryApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const v = (slug: string) => `/library/videos/${enc(slug)}`;
  return {
    list: (
      params: {
        q?: string;
        deity?: string;
        puja?: string;
        festival?: string;
        difficulty?: string;
        access?: string;
        cursor?: string | null;
        limit?: number;
      } = {},
    ) => send<VideoPage>("GET", `/library/videos${query(params)}`),
    get: (slug: string) => send<VideoDetail>("GET", v(slug)),
    related: (slug: string) => send<RelatedAnswer>("GET", `${v(slug)}/related`),
    /** 402 PREMIUM_REQUIRED, 401 for an anonymous request to a premium video. */
    playback: (slug: string) =>
      send<PlaybackAnswer>("POST", `${v(slug)}/playback`, { json: {} }),

    progress: (slug: string) => send<Progress>("GET", `${v(slug)}/progress`),
    saveProgress: (slug: string, input: { positionMs: number; durationMs: number }) =>
      send<Progress>("PUT", `${v(slug)}/progress`, { json: input }),

    bookmarks: (slug: string) => send<BookmarkList>("GET", `${v(slug)}/bookmarks`),
    addBookmark: (slug: string, input: { positionMs: number; label?: string }) =>
      send<Bookmark>("POST", `${v(slug)}/bookmarks`, { json: input }),
    removeBookmark: (slug: string, bookmarkId: string) =>
      send<void>("DELETE", `${v(slug)}/bookmarks/${enc(bookmarkId)}`),

    continueWatching: () => send<ContinueList>("GET", "/library/me/continue"),
  };
}
export type LibraryApi = ReturnType<typeof createLibraryApi>;
export const libraryApi: LibraryApi = createLibraryApi();

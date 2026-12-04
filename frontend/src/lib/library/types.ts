/**
 * Phase 8 library types (docs/PHASE8_CONTRACT.md "Types"). The first block mirrors the contract
 * verbatim. Everything marked ASSUMED is a shape the contract does not spell out; it is the one
 * place to align once backend slice 8b lands (like lib/temples/types.ts did for Phase 7).
 */

export type Difficulty = "beginner" | "intermediate" | "advanced";
export const DIFFICULTIES: readonly Difficulty[] = [
  "beginner",
  "intermediate",
  "advanced",
];
export type VideoAccess = "free" | "premium";
export const VIDEO_ACCESS: readonly VideoAccess[] = ["free", "premium"];

export interface TaxonRef {
  slug: string;
  nameEn: string;
  nameHi: string;
}

export interface VideoCard {
  slug: string;
  titleEn: string;
  titleHi: string;
  /** https URL (CDN) or null before a poster exists. */
  posterUrl: string | null;
  durationSeconds: number;
  difficulty: Difficulty;
  access: VideoAccess;
  deity?: TaxonRef;
  pujaTypeSlug?: string;
  festival?: TaxonRef;
  /** Only for a signed-in viewer, on the continue-watching list. */
  progress?: { positionMs: number; completed: boolean };
}

export interface StepMarker {
  id: string;
  startMs: number;
  endMs?: number;
  titleEn: string;
  titleHi: string;
}

export interface MantraMarker {
  id: string;
  startMs: number;
  endMs: number;
  textHi: string;
  textEn?: string;
  transliteration?: string;
}

export interface VideoDetail extends VideoCard {
  descriptionEn: string;
  descriptionHi: string;
  /** ASSUMED: ISO publish time (schema.org VideoObject needs an upload date; omitted from JSON-LD when absent). */
  publishedAt?: string | null;
  markers: { steps: StepMarker[]; mantras: MantraMarker[] };
}

/** GET /library/videos. */
export interface VideoPage {
  items: VideoCard[];
  nextCursor: string | null;
}

/** GET /library/me/continue. ASSUMED `{ items }` (the contract only says "in-progress videos, newest first, <= 12"). */
export interface ContinueList {
  items: VideoCard[];
}

/** POST /library/videos/:slug/playback. */
export interface PlaybackAnswer {
  hlsUrl: string;
  /** ISO time the signed URL stops working (free videos: the answer may carry a far-future time). */
  expiresAt: string;
  access: VideoAccess;
  /** Where to resume (0 for anonymous viewers and for a finished video). */
  startPositionMs: number;
  /** Who serves the stream (Phase 12e). Absent from older API answers, which are always R2. */
  provider?: "r2" | "cloudflare-stream";
  /** The separate signed token when `provider` is Cloudflare Stream; `hlsUrl` already contains it. */
  stream?: { token: string } | null;
}

/** 402 PREMIUM_REQUIRED `details.plans`. ASSUMED to match `PlanSummary` of GET /subscriptions/plans. */
export interface PremiumRequiredDetails {
  plans?: { code: string; period: string; amountPaise: number }[];
}

/** GET /library/videos/:slug/related. ASSUMED `items` is a list of VideoCard; `upsell` as in decision 15. */
export interface RelatedAnswer {
  items: VideoCard[];
  upsell: {
    bookLive?: { pujaTypeSlug: string };
    samagri?: { pujaTypeSlug: string };
  };
}

/** GET /library/videos/:slug/progress. ASSUMED `{ positionMs, durationMs, completed, updatedAt }` (decision 14), or 404 when none. */
export interface Progress {
  positionMs: number;
  durationMs: number;
  completed: boolean;
  updatedAt?: string;
}

/** `{ id, positionMs, label? }` (decision 14). `createdAt` and `video` (on /library/me/bookmarks) are ASSUMED. */
export interface Bookmark {
  id: string;
  positionMs: number;
  label: string | null;
  createdAt?: string;
}
export interface BookmarkList {
  items: Bookmark[];
}
export const BOOKMARK_LIMIT = 100;
export const BOOKMARK_LABEL_MAX = 120;

// ---------------------------------------------------------------------------------------
// Admin (8b). ASSUMED shapes.
// ---------------------------------------------------------------------------------------

export type VideoStatus =
  | "draft"
  | "uploading"
  | "processing"
  | "ready"
  | "published"
  | "failed"
  | "archived";
export const VIDEO_STATUSES: readonly VideoStatus[] = [
  "draft",
  "uploading",
  "processing",
  "ready",
  "published",
  "failed",
  "archived",
];

export type TranscodeState = "queued" | "running" | "succeeded" | "failed";

/** Metadata fields of POST /admin/library/videos and PATCH. ASSUMED camelCase names mirroring decision 10. */
export interface AdminVideoFields {
  titleEn: string;
  titleHi: string;
  descriptionEn: string;
  descriptionHi: string;
  deityId: string | null;
  pujaTypeId: string | null;
  festivalId: string | null;
  difficulty: Difficulty;
  access: VideoAccess;
}

/** GET /admin/library/videos row. ASSUMED. */
export interface AdminVideoRow {
  id: string;
  slug: string;
  titleEn: string;
  titleHi: string;
  status: VideoStatus;
  access: VideoAccess;
  difficulty: Difficulty;
  durationSeconds: number | null;
  posterUrl: string | null;
  publishedAt: string | null;
  transcode: AdminTranscode | null;
  failureReason: string | null;
  updatedAt: string;
}

export interface AdminTranscode {
  state: TranscodeState;
  attempts: number;
  lastError: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface AdminVideoPage {
  items: AdminVideoRow[];
  nextCursor: string | null;
}

/** GET /admin/library/videos/:id. ASSUMED: the row + all metadata + markers in the public split shape. */
export interface AdminVideoDetail extends AdminVideoRow, AdminVideoFields {
  renditions: { name: string; height: number }[];
  markers: { steps: StepMarker[]; mantras: MantraMarker[] };
}

/** POST /admin/library/videos/:id/upload-url. ASSUMED `{ url, method: "PUT", headers?, expiresAt, maxBytes? }`. */
export interface UploadUrlAnswer {
  url: string;
  headers?: Record<string, string>;
  expiresAt: string;
  maxBytes?: number;
}

export const SOURCE_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** One marker as PUT to /admin/library/videos/:id/markers (ASSUMED body `{ markers: AdminMarkerInput[] }`, flat, `kind` per row). */
export type AdminMarkerInput =
  | {
      kind: "step";
      startMs: number;
      endMs?: number | null;
      titleHi: string;
      titleEn: string;
    }
  | {
      kind: "mantra";
      startMs: number;
      endMs?: number | null;
      textHi: string;
      textEn?: string | null;
      transliteration?: string | null;
    };

/** Contract limits (decision 10). */
export const MAX_MARKERS = 500;

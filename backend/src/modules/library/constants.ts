/** Public library GETs (metadata only): same policy as the catalog (docs/PHASE8_CONTRACT.md, decision 16). */
export const PUBLIC_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=3600';

export const LIST_DEFAULT_LIMIT = 24;
export const LIST_MAX_LIMIT = 24;
export const RELATED_LIMIT = 6;
export const CONTINUE_LIMIT = 12;
export const MAX_MARKERS = 500;
export const MAX_BOOKMARKS = 100;
export const MAX_BOOKMARKS_LISTED = 100;
export const SEARCH_MAX_CHARS = 80;

/** A video is complete when the viewer passed this share of it; it never un-completes. */
export const COMPLETED_RATIO = 0.95;

export const UPLOAD_URL_TTL_SECONDS = 3600;
export const SOURCE_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export type SourceMime = (typeof SOURCE_MIME_TYPES)[number];
export const SOURCE_EXTENSION: Record<SourceMime, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};
export const DEFAULT_MAX_SOURCE_MB = 4096;

export const DEFAULT_PLAYBACK_TTL_SECONDS = 14_400;

/** The plans a 402 PREMIUM_REQUIRED points at (codes and periods of docs/PHASE8_CONTRACT.md, decision 12; prices come from GET /subscriptions/plans). */
export const PREMIUM_PLANS = [
  { code: 'premium_monthly', period: 'monthly' },
  { code: 'premium_yearly', period: 'yearly' },
] as const;

/** R2 layout (decision 6). Keys are server generated only; a client never chooses one. */
export const sourceKey = (videoId: string, ext: string) => `library-src/${videoId}/source.${ext}`;
export const sourcePrefix = (videoId: string) => `library-src/${videoId}/`;
export const outputPrefix = (videoId: string) => `library/${videoId}/`;
export const publicMarkerKey = (videoId: string) => `library/${videoId}/.public`;

/** The queue the transcoder consumes (its own Redis queue, not the API's `tredeva-jobs`). */
export const TRANSCODE_QUEUE_NAME = 'library-transcode';
export const TRANSCODE_JOB = 'library.transcode';
export const TRANSCODE_ATTEMPTS = 3;
export const TRANSCODE_BACKOFF_MS = 60_000;
/** A queued job that never reached the queue is pushed again after this long. */
export const REQUEUE_AFTER_MS = 5 * 60_000;
/** A job `running` for longer than this is declared failed (a crashed transcoder). */
export const STALE_RUNNING_MS = 8 * 3_600_000;

export interface TranscodeJobData {
  videoId: string;
  jobId: string;
}

import type { VideoAccess, VideoDifficulty, VideoStatus } from '../../../db/schema/library.js';
import type {
  AdminVideoListItem,
  BookmarkRecord,
  MarkerInput,
  MarkerRecord,
  ProgressRecord,
  RenditionRow,
  TranscodeJobRecord,
  TxAudit,
  UpsellInfo,
  VideoView,
} from './records.js';

export const LIBRARY_REPOSITORY = Symbol('LIBRARY_REPOSITORY');

export type SaveResult<T, R extends string> = { ok: true; value: T } | { ok: false; reason: R };
/** Builds the audit row from the state read INSIDE the transaction (so `before` is accurate). */
export type AuditBuilder<T> = (before: T | null, after: T | null) => TxAudit;

export interface PublishedListQuery {
  /** Free text over both titles (ILIKE and the simple tsvector). */
  search?: string;
  deitySlug?: string;
  pujaSlug?: string;
  festivalSlug?: string;
  difficulty?: VideoDifficulty;
  access?: VideoAccess;
  after?: { publishedAt: Date; id: string };
  /** Rows to return (the service asks for limit + 1). */
  limit: number;
}

export interface VideoInput {
  slug: string;
  titleEn: string;
  titleHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  deityId: string | null;
  pujaTypeId: string | null;
  festivalId: string | null;
  difficulty: VideoDifficulty;
  access: VideoAccess;
}
export type VideoPatch = Partial<VideoInput>;

export interface AdminListQuery {
  status?: VideoStatus;
  q?: string;
  afterSlug?: string;
  limit: number;
}

export interface UploadRequest {
  sourceKey: string;
  contentType: string;
  sizeBytes: number;
}

/** Reasons a transition is refused; `unmet` carries the missing publish requirements. */
export type StatusChangeResult =
  | { ok: true; value: VideoView }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid_transition'; from: VideoStatus }
  | { ok: false; reason: 'unmet'; missing: string[] };

/** What the publish rules look at (the repository reads it inside the transaction, under a row lock). */
export interface PublishFacts {
  stepMarkerCount: number;
  /** The latest start/end among all markers (0 when there are none). */
  lastMarkerMs: number;
}

export type TranscodeClaim =
  | { ok: true; job: TranscodeJobRecord; video: VideoView }
  | { ok: false; reason: 'not_found' | 'superseded' | 'finished' };

export interface LibraryRepository {
  // ------------------------------------------------------------------ public
  listPublished(q: PublishedListQuery): Promise<VideoView[]>;
  findPublishedBySlug(slug: string): Promise<VideoView | null>;
  listMarkers(videoId: string): Promise<MarkerRecord[]>;
  /** Other published videos, best match first: same puja type, then same deity, then newest. */
  relatedPublished(video: VideoView, limit: number): Promise<VideoView[]>;
  upsellInfo(pujaTypeId: string): Promise<UpsellInfo | null>;

  // ------------------------------------------------------------------ viewer
  getProgress(userId: string, videoId: string): Promise<ProgressRecord | null>;
  /** `completed` is sticky: an existing `true` stays true. */
  upsertProgress(input: {
    userId: string;
    videoId: string;
    positionMs: number;
    durationMs: number;
    completed: boolean;
    now: Date;
  }): Promise<ProgressRecord>;
  /** In-progress (not completed, position > 0) published videos, most recently watched first. */
  listContinue(
    userId: string,
    limit: number,
  ): Promise<{ video: VideoView; progress: ProgressRecord }[]>;
  listBookmarks(userId: string, videoId: string): Promise<BookmarkRecord[]>;
  listUserBookmarks(
    userId: string,
    limit: number,
  ): Promise<{ video: VideoView; bookmark: BookmarkRecord }[]>;
  addBookmark(input: {
    userId: string;
    videoId: string;
    positionMs: number;
    label: string | null;
    max: number;
  }): Promise<SaveResult<BookmarkRecord, 'limit'>>;
  deleteBookmark(userId: string, videoId: string, bookmarkId: string): Promise<boolean>;

  // ------------------------------------------------------------------ admin
  listAdminVideos(q: AdminListQuery): Promise<AdminVideoListItem[]>;
  findVideoById(id: string): Promise<VideoView | null>;
  latestJob(videoId: string): Promise<TranscodeJobRecord | null>;
  createVideoAudited(
    input: VideoInput,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'slug_taken' | 'bad_reference'>>;
  updateVideoAudited(
    id: string,
    patch: VideoPatch,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'slug_taken' | 'bad_reference' | 'published'>>;
  deleteVideoAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'published'>>;
  replaceMarkersAudited(
    id: string,
    markers: MarkerInput[],
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<MarkerRecord[], 'not_found' | 'beyond_duration'>>;
  setPosterAudited(
    id: string,
    posterKey: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found'>>;
  /** Links (or, with null, unlinks) the Cloudflare Stream uid of a video. 409-style `taken` when another video has it. */
  setStreamUidAudited(
    id: string,
    streamUid: string | null,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'uid_taken'>>;
  /** draft | uploading | failed | ready -> uploading, with the new (server generated) source key. */
  requestUploadAudited(
    id: string,
    upload: UploadRequest,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'invalid_transition'>>;
  /** uploading -> processing + a queued transcode job. */
  confirmUploadAudited(
    id: string,
    actorId: string,
    now: Date,
    audit: AuditBuilder<VideoView>,
  ): Promise<
    SaveResult<{ video: VideoView; job: TranscodeJobRecord }, 'not_found' | 'invalid_transition'>
  >;
  /** failed | ready -> processing + a new queued transcode job. */
  retryTranscodeAudited(
    id: string,
    actorId: string,
    now: Date,
    audit: AuditBuilder<VideoView>,
  ): Promise<
    SaveResult<{ video: VideoView; job: TranscodeJobRecord }, 'not_found' | 'invalid_transition'>
  >;
  /** The upload was refused (wrong size / type): back to draft or failed without a source. */
  rejectUploadAudited(
    id: string,
    reason: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found'>>;
  /** publish: ready -> published; unpublish: published -> ready. The rules run under the row lock. */
  setStatusAudited(
    id: string,
    to: 'published' | 'ready',
    allowedFrom: readonly VideoStatus[],
    rules: ((video: VideoView, facts: PublishFacts) => string[]) | null,
    now: Date,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<StatusChangeResult>;

  // ------------------------------------------------------------------ jobs (API side)
  /** Queued jobs older than `before` (their queue message may never have been sent). */
  listStaleQueuedJobs(before: Date, limit: number): Promise<TranscodeJobRecord[]>;
  /** Running jobs that started before `before` are declared failed (and their video with them). Returns how many. */
  failStaleRunningJobs(before: Date, reason: string, now: Date): Promise<number>;
  /** Published free videos / the rest, so the edge marker can be healed (`id`, `access`, `status`). */
  listMarkerTargets(): Promise<{ id: string; shouldBePublic: boolean }[]>;

  // ------------------------------------------------------------------ transcoder side (same tables)
  claimTranscode(input: { jobId: string; videoId: string; now: Date }): Promise<TranscodeClaim>;
  completeTranscode(input: {
    jobId: string;
    videoId: string;
    durationSeconds: number;
    renditions: RenditionRow[];
    now: Date;
  }): Promise<boolean>;
  failTranscode(input: {
    jobId: string;
    videoId: string;
    reason: string;
    /** The last attempt: the job and the video become failed. Otherwise the job goes back to queued. */
    final: boolean;
    now: Date;
  }): Promise<void>;
}

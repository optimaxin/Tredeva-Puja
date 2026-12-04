import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import type { VideoStatus } from '../../db/schema/library.js';
import type { JobQueue } from '../../queue/job-queue.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  IMAGE_EXTENSION,
  IMAGE_MIME_TYPES,
  MAX_IMAGE_BYTES,
  type ImageMime,
} from '../catalog/constants.js';
import { sniffMime } from '../pandits/files.js';
import {
  outputPrefix,
  publicMarkerKey,
  SOURCE_EXTENSION,
  SOURCE_MIME_TYPES,
  sourceKey,
  sourcePrefix,
  UPLOAD_URL_TTL_SECONDS,
  type SourceMime,
} from './constants.js';
import type {
  AdminListQueryInput,
  CreateVideoInput,
  MarkersBody,
  UpdateVideoInput,
  UploadUrlBody,
} from './dto/schemas.js';
import {
  badReference,
  imageTooLarge,
  invalidTransition,
  libraryNotConfigured,
  markersInvalid,
  publishRequirementsUnmet,
  slugTaken,
  streamLockFailed,
  streamNotConfigured,
  streamUidTaken,
  unsupportedImageType,
  uploadNotFound,
  uploadTooLarge,
  uploadTypeUnsupported,
  videoNotFound,
  videoNotReady,
  videoPublished,
} from './errors.js';
import { canPlay, LIBRARY_CONFIG, signedHlsUrl, type LibraryConfig } from './library-config.js';
import { LIBRARY_CLOCK, type LibraryClock } from './library-viewer.service.js';
import { STREAM_ADMIN, type StreamAdmin } from './stream/cloudflare-stream.js';
import { validateMarkers } from './marker-rules.js';
import { publishProblems } from './publish-rules.js';
import {
  LIBRARY_REPOSITORY,
  type AuditBuilder,
  type LibraryRepository,
} from './repositories/library.repository.js';
import type {
  MarkerInput,
  TranscodeJobRecord,
  TxAudit,
  VideoView,
} from './repositories/records.js';
import { LIBRARY_STORAGE, type LibraryStorage } from './storage/library-storage.js';
import { enqueueTranscode } from './transcode-enqueue.js';
import { TRANSCODE_QUEUE } from './transcode-queue.js';
import { toAdminVideo, toMarkerViews } from './view.js';

const ALL_BUT_PUBLISHED: readonly VideoStatus[] = [
  'draft',
  'uploading',
  'processing',
  'ready',
  'failed',
  'archived',
];
const PREVIEW_TTL_SECONDS = 3600;
const MAX_SLUG_ATTEMPTS = 50;

/** `Ganesh Puja (Vidhi)!` -> `ganesh-puja-vidhi`; always a valid slug of at most 70 characters. */
export function slugFromTitle(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
  return s === '' ? 'video' : s;
}
const BLANK = (s: string | null | undefined) => s === null || s === undefined || s.trim() === '';

// Audit rows go through redactPii, which blanks any key that starts with "name": use "title".
const summary = (v: VideoView | null) =>
  v && {
    slug: v.slug,
    status: v.status,
    titleEn: v.titleEn,
    titleHi: v.titleHi,
    access: v.access,
    difficulty: v.difficulty,
    deityId: v.deityId,
    pujaTypeId: v.pujaTypeId,
    festivalId: v.festivalId,
    durationSeconds: v.durationSeconds,
    posterKey: v.posterKey,
    streamLinked: v.streamUid !== null,
    sourceKey: v.sourceKey,
    sourceSizeBytes: v.sourceSizeBytes,
  };

/**
 * Admin side of the library (permission `library.manage` is enforced on the controller). Every write commits its audit
 * row in the same transaction as the change. Video bytes never pass through the API: the browser PUTs to R2 with a
 * presigned URL, the API HEAD-checks the object and enqueues the transcode (decision 7). Source keys are generated
 * here only; a filename never reaches a path (decision 17).
 */
@Injectable()
export class LibraryAdminService {
  private readonly logger = new Logger(LibraryAdminService.name);

  constructor(
    @Inject(LIBRARY_REPOSITORY) private readonly repo: LibraryRepository,
    @Inject(LIBRARY_STORAGE) private readonly storage: LibraryStorage,
    @Inject(LIBRARY_CONFIG) private readonly cfg: LibraryConfig,
    @Inject(TRANSCODE_QUEUE) private readonly queue: JobQueue,
    @Optional() @Inject(LIBRARY_CLOCK) private readonly clock: LibraryClock = () => new Date(),
    @Optional() @Inject(STREAM_ADMIN) private readonly streamAdmin?: StreamAdmin,
  ) {}

  private audit(
    meta: AuditMeta,
    action: string,
    targetId: () => string,
    extra?: Record<string, unknown>,
  ): AuditBuilder<VideoView> {
    return (before, after): TxAudit => ({
      action,
      targetType: 'library_video',
      targetId: targetId(),
      requestId: meta.requestId,
      ip: meta.ip,
      before: summary(before),
      after: { ...(summary(after) ?? {}), ...(extra ?? {}) },
    });
  }

  private async view(id: string) {
    const v = await this.repo.findVideoById(id);
    if (!v) throw videoNotFound();
    const [job, markers] = await Promise.all([this.repo.latestJob(id), this.repo.listMarkers(id)]);
    return { ...toAdminVideo(v, job, this.cfg), markers: toMarkerViews(markers) };
  }

  private requireStorage(): void {
    if (!this.storage.isConfigured()) throw libraryNotConfigured();
  }

  // ===================================================================== read
  async list(q: AdminListQueryInput) {
    const page = parsePageQuery(
      { cursor: q.cursor, limit: q.limit },
      {
        validate: (v): v is { s: string } => typeof v.s === 'string',
        defaultLimit: q.limit,
        maxLimit: 100,
      },
    );
    const rows = await this.repo.listAdminVideos({
      status: q.status,
      q: q.q,
      afterSlug: page.after?.s,
      limit: page.fetchLimit,
    });
    const result = buildPage(rows, page.limit, (last) => ({ s: last.video.slug }));
    return {
      items: result.items.map((r) => toAdminVideo(r.video, r.job, this.cfg)),
      nextCursor: result.nextCursor,
    };
  }

  get(id: string) {
    return this.view(id);
  }

  // ===================================================================== metadata
  /**
   * Without a `slug` the server derives one from `titleEn` (unique: `-2`, `-3`, ... on a collision). An explicit slug that is
   * taken is a 409 SLUG_TAKEN.
   */
  async create(actor: AuthUser, input: CreateVideoInput, meta: AuditMeta) {
    const { slug: given, ...rest } = input;
    const base = given ?? slugFromTitle(input.titleEn);
    for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt++) {
      const slug = attempt === 1 ? base : `${base.slice(0, 76)}-${attempt}`;
      const r = await this.repo.createVideoAudited({ ...rest, slug }, actor.id, (_b, after) =>
        this.audit(meta, 'library.video.create', () => after?.id ?? '')(null, after),
      );
      if (r.ok) return this.view(r.value.id);
      if (r.reason === 'bad_reference') throw badReference('deity, puja type or festival');
      if (given !== undefined) throw slugTaken();
    }
    throw slugTaken();
  }

  async update(actor: AuthUser, id: string, patch: UpdateVideoInput, meta: AuditMeta) {
    const current = await this.repo.findVideoById(id);
    if (!current) throw videoNotFound();
    if (current.status === 'published') {
      // A live video keeps what the publish rules asked for.
      const missing: string[] = [];
      if (
        (patch.titleEn !== undefined && BLANK(patch.titleEn)) ||
        (patch.titleHi !== undefined && BLANK(patch.titleHi))
      ) {
        missing.push('titles');
      }
      if (
        (patch.descriptionEn !== undefined && BLANK(patch.descriptionEn)) ||
        (patch.descriptionHi !== undefined && BLANK(patch.descriptionHi))
      ) {
        missing.push('descriptions');
      }
      if (missing.length > 0) throw publishRequirementsUnmet(missing);
    }
    const r = await this.repo.updateVideoAudited(
      id,
      patch,
      actor.id,
      this.audit(meta, 'library.video.update', () => id, { changed: Object.keys(patch) }),
    );
    if (!r.ok) {
      if (r.reason === 'slug_taken') throw slugTaken();
      if (r.reason === 'bad_reference') throw badReference('deity, puja type or festival');
      if (r.reason === 'published') throw videoPublished('change its slug');
      throw videoNotFound();
    }
    if (
      r.value.status === 'published' &&
      patch.access !== undefined &&
      patch.access !== current.access
    ) {
      await this.syncPublicMarker(r.value);
    }
    return this.view(id);
  }

  async remove(actor: AuthUser, id: string, meta: AuditMeta): Promise<void> {
    const r = await this.repo.deleteVideoAudited(
      id,
      actor.id,
      this.audit(meta, 'library.video.delete', () => id),
    );
    if (!r.ok) throw r.reason === 'published' ? videoPublished('delete it') : videoNotFound();
    // Best effort, after the row is gone: the objects are unreachable either way.
    await this.removeAll(outputPrefix(id));
    await this.removeAll(sourcePrefix(id));
  }

  private async removeAll(prefix: string): Promise<void> {
    try {
      for (const key of await this.storage.list(prefix)) await this.storage.remove(key);
    } catch (err) {
      this.logger.warn({ err }, 'could not clear library storage');
    }
  }

  // ===================================================================== upload + transcode
  async uploadUrl(actor: AuthUser, id: string, body: UploadUrlBody, meta: AuditMeta) {
    this.requireStorage();
    if (!(SOURCE_MIME_TYPES as readonly string[]).includes(body.contentType)) {
      throw uploadTypeUnsupported();
    }
    if (body.sizeBytes > this.cfg.maxSourceBytes) {
      throw uploadTooLarge(Math.floor(this.cfg.maxSourceBytes / (1024 * 1024)));
    }
    const mime = body.contentType as SourceMime;
    const before = await this.repo.findVideoById(id);
    if (!before) throw videoNotFound();
    const key = sourceKey(id, SOURCE_EXTENSION[mime]);
    const r = await this.repo.requestUploadAudited(
      id,
      { sourceKey: key, contentType: mime, sizeBytes: body.sizeBytes },
      actor.id,
      this.audit(meta, 'library.video.upload-url', () => id),
    );
    if (!r.ok) {
      if (r.reason === 'invalid_transition') throw invalidTransition(before.status, 'uploading');
      throw videoNotFound();
    }
    // A new source with another extension replaces the old object.
    if (before.sourceKey && before.sourceKey !== key) await this.storage.remove(before.sourceKey);
    const presigned = this.storage.presignUpload(key, mime, UPLOAD_URL_TTL_SECONDS);
    return {
      url: presigned.url,
      method: presigned.method,
      headers: presigned.headers,
      expiresAt: presigned.expiresAt.toISOString(),
      maxBytes: this.cfg.maxSourceBytes,
    };
  }

  async confirmUpload(actor: AuthUser, id: string, meta: AuditMeta) {
    this.requireStorage();
    const video = await this.repo.findVideoById(id);
    if (!video) throw videoNotFound();
    if (video.status !== 'uploading' || !video.sourceKey) {
      throw invalidTransition(video.status, 'processing');
    }
    const info = await this.storage.head(video.sourceKey);
    if (!info) throw uploadNotFound();
    const tooBig = info.sizeBytes > this.cfg.maxSourceBytes;
    const wrongType =
      info.contentType !== null &&
      info.contentType.split(';')[0]!.trim().toLowerCase() !== video.sourceContentType;
    if (tooBig || wrongType || info.sizeBytes <= 0) {
      // Refused: the object is removed and the video goes back to draft so the admin can start over.
      await this.storage.remove(video.sourceKey);
      await this.repo.rejectUploadAudited(
        id,
        tooBig ? 'source too large' : 'source type mismatch',
        actor.id,
        this.audit(meta, 'library.video.upload-rejected', () => id),
      );
      throw tooBig
        ? uploadTooLarge(Math.floor(this.cfg.maxSourceBytes / (1024 * 1024)))
        : uploadTypeUnsupported();
    }
    const r = await this.repo.confirmUploadAudited(
      id,
      actor.id,
      this.clock(),
      this.audit(meta, 'library.video.confirm-upload', () => id, { sizeBytes: info.sizeBytes }),
    );
    if (!r.ok) {
      throw r.reason === 'not_found'
        ? videoNotFound()
        : invalidTransition(video.status, 'processing');
    }
    await this.push(r.value.job);
    return this.view(id);
  }

  async retryTranscode(actor: AuthUser, id: string, meta: AuditMeta) {
    const video = await this.repo.findVideoById(id);
    if (!video) throw videoNotFound();
    const r = await this.repo.retryTranscodeAudited(
      id,
      actor.id,
      this.clock(),
      this.audit(meta, 'library.video.retry-transcode', () => id),
    );
    if (!r.ok) {
      throw r.reason === 'not_found'
        ? videoNotFound()
        : invalidTransition(video.status, 'processing');
    }
    await this.push(r.value.job);
    return this.view(id);
  }

  /** A failed push is not an error: the job row stays `queued` and the hourly reconcile pushes it again. */
  private async push(job: TranscodeJobRecord): Promise<void> {
    try {
      await enqueueTranscode(this.queue, { videoId: job.videoId, jobId: job.id });
    } catch (err) {
      this.logger.error(
        { err },
        'could not enqueue the transcode job; the reconcile job will retry',
      );
    }
  }

  // ===================================================================== markers, poster
  async setMarkers(actor: AuthUser, id: string, body: MarkersBody, meta: AuditMeta) {
    const video = await this.repo.findVideoById(id);
    if (!video) throw videoNotFound();
    const inputs: MarkerInput[] = body.markers.map((m) =>
      m.kind === 'mantra'
        ? {
            kind: 'mantra',
            startMs: m.startMs,
            endMs: m.endMs,
            textHi: m.textHi,
            textEn: m.textEn,
            transliteration: m.transliteration,
            titleHi: null,
            titleEn: null,
          }
        : {
            kind: 'step',
            startMs: m.startMs,
            endMs: m.endMs,
            textHi: null,
            textEn: null,
            transliteration: null,
            titleHi: m.titleHi,
            titleEn: m.titleEn,
          },
    );
    const problems = validateMarkers(inputs, video.durationSeconds);
    if (problems.length > 0) throw markersInvalid(problems);
    const r = await this.repo.replaceMarkersAudited(
      id,
      inputs,
      actor.id,
      this.audit(meta, 'library.video.markers', () => id, {
        steps: inputs.filter((m) => m.kind === 'step').length,
        mantras: inputs.filter((m) => m.kind === 'mantra').length,
      }),
    );
    if (!r.ok) {
      if (r.reason === 'beyond_duration') {
        throw markersInvalid([
          { path: 'markers', message: 'A marker is beyond the video duration' },
        ]);
      }
      throw videoNotFound();
    }
    return toMarkerViews(r.value);
  }

  /** Same checks as catalog images (size, magic bytes that match the declared type); content-addressed key, immutable. */
  async setPoster(
    actor: AuthUser,
    id: string,
    body: unknown,
    contentType: string,
    meta: AuditMeta,
  ) {
    if (!Buffer.isBuffer(body)) throw unsupportedImageType();
    if (body.length > MAX_IMAGE_BYTES) throw imageTooLarge(MAX_IMAGE_BYTES / (1024 * 1024));
    const declared = contentType.split(';')[0]!.trim().toLowerCase();
    const sniffed = sniffMime(body);
    if (
      !sniffed ||
      !(IMAGE_MIME_TYPES as readonly string[]).includes(sniffed) ||
      sniffed !== declared
    ) {
      throw unsupportedImageType();
    }
    this.requireStorage();
    const video = await this.repo.findVideoById(id);
    if (!video) throw videoNotFound();
    const mime = sniffed as ImageMime;
    const digest = createHash('sha256').update(body).digest('hex').slice(0, 8);
    const key = `${outputPrefix(id)}poster-${digest}.${IMAGE_EXTENSION[mime]}`;
    await this.storage.put(key, body, mime, 'public, max-age=31536000, immutable');
    const r = await this.repo.setPosterAudited(
      id,
      key,
      actor.id,
      this.audit(meta, 'library.video.poster', () => id),
    );
    if (!r.ok) {
      if (key !== video.posterKey) await this.storage.remove(key);
      throw videoNotFound();
    }
    if (video.posterKey && video.posterKey !== key) await this.storage.remove(video.posterKey);
    const withUrl = toAdminVideo(r.value, null, this.cfg);
    return { posterKey: key, posterUrl: withUrl.posterUrl };
  }

  // ===================================================================== cloudflare stream (phase 12e)
  /**
   * Links a Cloudflare Stream uid to a video (or unlinks with null). Linking first locks the Stream video to signed URLs
   * and to our domains; if that is not possible the video is NOT linked, so a linked video is never publicly playable by uid.
   * Playback only uses Stream when LIBRARY_STREAM_ENABLED is on, so linking in advance is safe.
   */
  async linkStream(actor: AuthUser, id: string, streamUid: string | null, meta: AuditMeta) {
    if (streamUid !== null) {
      if (!this.streamAdmin?.isConfigured()) throw streamNotConfigured();
      try {
        await this.streamAdmin.lockVideo(streamUid);
      } catch (err) {
        this.logger.warn(`stream lock failed for video ${id}: ${(err as Error).message}`);
        throw streamLockFailed();
      }
    }
    const r = await this.repo.setStreamUidAudited(
      id,
      streamUid,
      actor.id,
      this.audit(meta, streamUid ? 'library.video.stream.link' : 'library.video.stream.unlink', () => id),
    );
    if (!r.ok) {
      if (r.reason === 'uid_taken') throw streamUidTaken();
      throw videoNotFound();
    }
    return this.view(id);
  }

  // ===================================================================== publish
  async publish(actor: AuthUser, id: string, meta: AuditMeta) {
    const r = await this.repo.setStatusAudited(
      id,
      'published',
      ALL_BUT_PUBLISHED,
      publishProblems,
      this.clock(),
      actor.id,
      this.audit(meta, 'library.video.publish', () => id),
    );
    if (!r.ok) {
      if (r.reason === 'unmet') throw publishRequirementsUnmet(r.missing);
      if (r.reason === 'invalid_transition') throw invalidTransition(r.from, 'published');
      throw videoNotFound();
    }
    await this.syncPublicMarker(r.value);
    return this.view(id);
  }

  async unpublish(actor: AuthUser, id: string, meta: AuditMeta) {
    const r = await this.repo.setStatusAudited(
      id,
      'ready',
      ['published'],
      null,
      this.clock(),
      actor.id,
      this.audit(meta, 'library.video.unpublish', () => id),
    );
    if (!r.ok) {
      if (r.reason === 'invalid_transition') throw invalidTransition(r.from, 'ready');
      throw videoNotFound();
    }
    await this.syncPublicMarker(r.value);
    return this.view(id);
  }

  /**
   * The edge serves `/v/<id>/...` (no token) only while `library/<id>/.public` exists: present for a published FREE video,
   * absent otherwise. Best effort here; the hourly reconcile heals a failed call.
   */
  async syncPublicMarker(v: Pick<VideoView, 'id' | 'status' | 'access'>): Promise<void> {
    if (!this.storage.isConfigured()) return;
    try {
      if (v.status === 'published' && v.access === 'free') {
        await this.storage.put(
          publicMarkerKey(v.id),
          Buffer.alloc(0),
          'application/octet-stream',
          'no-store',
        );
      } else {
        await this.storage.remove(publicMarkerKey(v.id));
      }
    } catch (err) {
      this.logger.error({ err }, 'could not sync the public marker; the reconcile job will retry');
    }
  }

  /** A short-lived signed master URL so an admin can watch a processed video before publishing (any access level). */
  async preview(id: string) {
    const v = await this.repo.findVideoById(id);
    if (!v) throw videoNotFound();
    if (v.status !== 'ready' && v.status !== 'published') throw videoNotReady(v.status);
    if (!canPlay(this.cfg)) throw libraryNotConfigured();
    const signed = signedHlsUrl(this.cfg, v.id, this.clock().getTime(), PREVIEW_TTL_SECONDS);
    return { hlsUrl: signed.url, expiresAt: signed.expiresAt.toISOString() };
  }
}

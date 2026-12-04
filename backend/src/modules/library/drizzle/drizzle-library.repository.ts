import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import { DbService, type Database } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { deities, festivals, pujaTypes, pujaTypeModes } from '../../../db/schema/catalog.js';
import type * as schema from '../../../db/schema/index.js';
import {
  libraryBookmarks,
  libraryProgress,
  libraryTranscodeJobs,
  libraryVideoMarkers,
  libraryVideos,
  type LibraryMarkerRow,
  type LibraryTranscodeJobRow,
  type LibraryVideoRow,
  type VideoStatus,
} from '../../../db/schema/library.js';
import { redactPii } from '../../admin/pii-mask.js';
import { escapeLike } from '../../catalog/text.js';
import { lastMarkerMs } from '../marker-rules.js';
import type {
  AdminListQuery,
  AuditBuilder,
  LibraryRepository,
  PublishedListQuery,
  PublishFacts,
  SaveResult,
  StatusChangeResult,
  TranscodeClaim,
  UploadRequest,
  VideoInput,
  VideoPatch,
} from '../repositories/library.repository.js';
import type {
  AdminVideoListItem,
  BookmarkRecord,
  MarkerInput,
  MarkerRecord,
  ProgressRecord,
  RefRecord,
  RenditionRow,
  TranscodeJobRecord,
  TxAudit,
  UpsellInfo,
  VideoRecord,
  VideoView,
} from '../repositories/records.js';

/** The Drizzle client or a transaction of it: both expose the same query builders. */
type Q = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** All the repository needs from the database service (the transcoder passes a plain object, not a Nest provider). */
export interface LibraryDb {
  readonly client: Database;
}

const OPEN = ['queued', 'running'] as const;
const strip = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;

const uniqueConstraint = (err: unknown): string | undefined => {
  for (let e: unknown = err, d = 0; e && typeof e === 'object' && d < 4; d++) {
    const r = e as {
      code?: unknown;
      constraint_name?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (r.code === '23505') {
      const n = r.constraint_name ?? r.constraint;
      return typeof n === 'string' ? n : '';
    }
    e = r.cause;
  }
  return undefined;
};
const isFkViolation = (err: unknown): boolean => {
  for (let e: unknown = err, d = 0; e && typeof e === 'object' && d < 4; d++) {
    const r = e as { code?: unknown; cause?: unknown };
    if (r.code === '23503') return true;
    e = r.cause;
  }
  return false;
};

const toRecord = (r: LibraryVideoRow): VideoRecord => ({
  id: r.id,
  slug: r.slug,
  titleEn: r.titleEn,
  titleHi: r.titleHi,
  descriptionEn: r.descriptionEn,
  descriptionHi: r.descriptionHi,
  deityId: r.deityId,
  pujaTypeId: r.pujaTypeId,
  festivalId: r.festivalId,
  difficulty: r.difficulty,
  access: r.access,
  durationSeconds: r.durationSeconds,
  posterKey: r.posterKey,
  streamUid: r.streamUid,
  sourceKey: r.sourceKey,
  sourceContentType: r.sourceContentType,
  sourceSizeBytes: r.sourceSizeBytes,
  renditions: r.renditions,
  status: r.status,
  failureReason: r.failureReason,
  publishedAt: r.publishedAt,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});
const toMarker = (r: LibraryMarkerRow): MarkerRecord => ({
  id: r.id,
  videoId: r.videoId,
  kind: r.kind,
  startMs: r.startMs,
  endMs: r.endMs,
  textHi: r.textHi,
  textEn: r.textEn,
  transliteration: r.transliteration,
  titleHi: r.titleHi,
  titleEn: r.titleEn,
});
const toJob = (r: LibraryTranscodeJobRow): TranscodeJobRecord => ({
  id: r.id,
  videoId: r.videoId,
  state: r.state,
  attempts: r.attempts,
  lastError: r.lastError,
  sourceKey: r.sourceKey,
  requestedBy: r.requestedBy,
  queuedAt: r.queuedAt,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  createdAt: r.createdAt,
});

@Injectable()
export class DrizzleLibraryRepository implements LibraryRepository {
  constructor(@Inject(DbService) private readonly dbService: LibraryDb) {}

  private get db(): Database {
    return this.dbService.client;
  }

  private async insertAudit(tx: Tx, actorId: string, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  // ===================================================================== view assembly

  /** Attaches the deity, festival and puja-type slug to video rows (3 batched queries, order kept). */
  private async toViews(q: Q, rows: LibraryVideoRow[]): Promise<VideoView[]> {
    if (rows.length === 0) return [];
    const ids = (pick: (r: LibraryVideoRow) => string | null) => [
      ...new Set(rows.map(pick).filter((v): v is string => !!v)),
    ];
    const deityIds = ids((r) => r.deityId);
    const festivalIds = ids((r) => r.festivalId);
    const pujaIds = ids((r) => r.pujaTypeId);
    const [deis, fests, pujas] = await Promise.all([
      deityIds.length
        ? q
            .select({
              id: deities.id,
              slug: deities.slug,
              nameEn: deities.nameEn,
              nameHi: deities.nameHi,
            })
            .from(deities)
            .where(inArray(deities.id, deityIds))
        : Promise.resolve([] as RefRecord[]),
      festivalIds.length
        ? q
            .select({
              id: festivals.id,
              slug: festivals.slug,
              nameEn: festivals.nameEn,
              nameHi: festivals.nameHi,
            })
            .from(festivals)
            .where(inArray(festivals.id, festivalIds))
        : Promise.resolve([] as RefRecord[]),
      pujaIds.length
        ? q
            .select({ id: pujaTypes.id, slug: pujaTypes.slug })
            .from(pujaTypes)
            .where(inArray(pujaTypes.id, pujaIds))
        : Promise.resolve([] as { id: string; slug: string }[]),
    ]);
    const deityById = new Map(deis.map((d) => [d.id, d]));
    const festivalById = new Map(fests.map((f) => [f.id, f]));
    const pujaById = new Map(pujas.map((p) => [p.id, p.slug]));
    return rows.map((r) => ({
      ...toRecord(r),
      deity: r.deityId ? (deityById.get(r.deityId) ?? null) : null,
      festival: r.festivalId ? (festivalById.get(r.festivalId) ?? null) : null,
      pujaTypeSlug: r.pujaTypeId ? (pujaById.get(r.pujaTypeId) ?? null) : null,
    }));
  }

  private async viewById(q: Q, id: string): Promise<VideoView | null> {
    const [row] = await q.select().from(libraryVideos).where(eq(libraryVideos.id, id));
    return row ? ((await this.toViews(q, [row]))[0] ?? null) : null;
  }

  // ===================================================================== public

  async listPublished(q: PublishedListQuery): Promise<VideoView[]> {
    const conds: (SQL | undefined)[] = [eq(libraryVideos.status, 'published')];
    if (q.access) conds.push(eq(libraryVideos.access, q.access));
    if (q.difficulty) conds.push(eq(libraryVideos.difficulty, q.difficulty));
    if (q.deitySlug) {
      conds.push(
        sql`${libraryVideos.deityId} in (select id from deities where slug = ${q.deitySlug})`,
      );
    }
    if (q.pujaSlug) {
      conds.push(
        sql`${libraryVideos.pujaTypeId} in (select id from puja_types where slug = ${q.pujaSlug})`,
      );
    }
    if (q.festivalSlug) {
      conds.push(
        sql`${libraryVideos.festivalId} in (select id from festivals where slug = ${q.festivalSlug})`,
      );
    }
    if (q.search) {
      const like = `%${escapeLike(q.search.toLowerCase())}%`;
      conds.push(
        or(
          sql`lower(${libraryVideos.titleEn}) like ${like}`,
          sql`lower(${libraryVideos.titleHi}) like ${like}`,
          sql`library_videos.search_tsv @@ plainto_tsquery('simple', ${q.search})`,
        ),
      );
    }
    if (q.after) {
      conds.push(
        or(
          lt(libraryVideos.publishedAt, q.after.publishedAt),
          and(eq(libraryVideos.publishedAt, q.after.publishedAt), lt(libraryVideos.id, q.after.id)),
        ),
      );
    }
    const rows = await this.db
      .select()
      .from(libraryVideos)
      .where(and(...conds))
      .orderBy(desc(libraryVideos.publishedAt), desc(libraryVideos.id))
      .limit(q.limit);
    return this.toViews(this.db, rows);
  }

  async findPublishedBySlug(slug: string): Promise<VideoView | null> {
    const [row] = await this.db
      .select()
      .from(libraryVideos)
      .where(and(eq(libraryVideos.slug, slug), eq(libraryVideos.status, 'published')));
    return row ? ((await this.toViews(this.db, [row]))[0] ?? null) : null;
  }

  async listMarkers(videoId: string): Promise<MarkerRecord[]> {
    const rows = await this.db
      .select()
      .from(libraryVideoMarkers)
      .where(eq(libraryVideoMarkers.videoId, videoId))
      .orderBy(asc(libraryVideoMarkers.startMs), asc(libraryVideoMarkers.kind));
    return rows.map(toMarker);
  }

  async relatedPublished(video: VideoView, limit: number): Promise<VideoView[]> {
    const score: SQL[] = [];
    if (video.pujaTypeId)
      score.push(
        sql`(case when ${libraryVideos.pujaTypeId} = ${video.pujaTypeId} then 2 else 0 end)`,
      );
    if (video.deityId)
      score.push(sql`(case when ${libraryVideos.deityId} = ${video.deityId} then 1 else 0 end)`);
    const rows = await this.db
      .select()
      .from(libraryVideos)
      .where(and(eq(libraryVideos.status, 'published'), sql`${libraryVideos.id} <> ${video.id}`))
      .orderBy(
        ...(score.length ? [desc(sql`(${sql.join(score, sql` + `)})`)] : []),
        desc(libraryVideos.publishedAt),
        desc(libraryVideos.id),
      )
      .limit(limit);
    return this.toViews(this.db, rows);
  }

  async upsellInfo(pujaTypeId: string): Promise<UpsellInfo | null> {
    const [p] = await this.db
      .select({ slug: pujaTypes.slug, status: pujaTypes.status, kit: pujaTypes.samagriKitId })
      .from(pujaTypes)
      .where(eq(pujaTypes.id, pujaTypeId));
    if (!p) return null;
    const [online] = await this.db
      .select({ id: pujaTypeModes.id })
      .from(pujaTypeModes)
      .where(
        and(
          eq(pujaTypeModes.pujaTypeId, pujaTypeId),
          eq(pujaTypeModes.mode, 'online'),
          sql`${pujaTypeModes.basePricePaise} is not null`,
        ),
      )
      .limit(1);
    return {
      pujaTypeSlug: p.slug,
      onlinePublished: p.status === 'published' && !!online,
      samagriKitId: p.kit,
    };
  }

  // ===================================================================== viewer

  async getProgress(userId: string, videoId: string): Promise<ProgressRecord | null> {
    const [r] = await this.db
      .select()
      .from(libraryProgress)
      .where(and(eq(libraryProgress.userId, userId), eq(libraryProgress.videoId, videoId)));
    return r ?? null;
  }

  async upsertProgress(input: {
    userId: string;
    videoId: string;
    positionMs: number;
    durationMs: number;
    completed: boolean;
    now: Date;
  }): Promise<ProgressRecord> {
    const [r] = await this.db
      .insert(libraryProgress)
      .values({
        userId: input.userId,
        videoId: input.videoId,
        positionMs: input.positionMs,
        durationMs: input.durationMs,
        completed: input.completed,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: [libraryProgress.userId, libraryProgress.videoId],
        set: {
          positionMs: input.positionMs,
          durationMs: input.durationMs,
          // never un-completes
          completed: sql`${libraryProgress.completed} or excluded.completed`,
          updatedAt: input.now,
        },
      })
      .returning();
    return r!;
  }

  async listContinue(userId: string, limit: number) {
    const rows = await this.db
      .select({ progress: libraryProgress, video: libraryVideos })
      .from(libraryProgress)
      .innerJoin(libraryVideos, eq(libraryVideos.id, libraryProgress.videoId))
      .where(
        and(
          eq(libraryProgress.userId, userId),
          eq(libraryProgress.completed, false),
          gt(libraryProgress.positionMs, 0),
          eq(libraryVideos.status, 'published'),
        ),
      )
      .orderBy(desc(libraryProgress.updatedAt))
      .limit(limit);
    const views = await this.toViews(
      this.db,
      rows.map((r) => r.video),
    );
    return rows.map((r, i) => ({ video: views[i]!, progress: r.progress }));
  }

  async listBookmarks(userId: string, videoId: string): Promise<BookmarkRecord[]> {
    return this.db
      .select()
      .from(libraryBookmarks)
      .where(and(eq(libraryBookmarks.userId, userId), eq(libraryBookmarks.videoId, videoId)))
      .orderBy(asc(libraryBookmarks.positionMs), asc(libraryBookmarks.createdAt));
  }

  async listUserBookmarks(userId: string, limit: number) {
    const rows = await this.db
      .select({ bookmark: libraryBookmarks, video: libraryVideos })
      .from(libraryBookmarks)
      .innerJoin(libraryVideos, eq(libraryVideos.id, libraryBookmarks.videoId))
      .where(and(eq(libraryBookmarks.userId, userId), eq(libraryVideos.status, 'published')))
      .orderBy(desc(libraryBookmarks.createdAt))
      .limit(limit);
    const views = await this.toViews(
      this.db,
      rows.map((r) => r.video),
    );
    return rows.map((r, i) => ({ video: views[i]!, bookmark: r.bookmark }));
  }

  async addBookmark(input: {
    userId: string;
    videoId: string;
    positionMs: number;
    label: string | null;
    max: number;
  }): Promise<SaveResult<BookmarkRecord, 'limit'>> {
    return this.db.transaction(async (tx) => {
      // Serialises one user's inserts so two parallel requests cannot both slip under the cap.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.userId}, 0))`);
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(libraryBookmarks)
        .where(eq(libraryBookmarks.userId, input.userId));
      if (n >= input.max) return { ok: false as const, reason: 'limit' as const };
      const [row] = await tx
        .insert(libraryBookmarks)
        .values({
          userId: input.userId,
          videoId: input.videoId,
          positionMs: input.positionMs,
          label: input.label,
        })
        .returning();
      return { ok: true as const, value: row! };
    });
  }

  async deleteBookmark(userId: string, videoId: string, bookmarkId: string): Promise<boolean> {
    const rows = await this.db
      .delete(libraryBookmarks)
      .where(
        and(
          eq(libraryBookmarks.id, bookmarkId),
          eq(libraryBookmarks.userId, userId),
          eq(libraryBookmarks.videoId, videoId),
        ),
      )
      .returning({ id: libraryBookmarks.id });
    return rows.length > 0;
  }

  // ===================================================================== admin

  async listAdminVideos(q: AdminListQuery): Promise<AdminVideoListItem[]> {
    const conds: (SQL | undefined)[] = [];
    if (q.status) conds.push(eq(libraryVideos.status, q.status));
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      conds.push(
        or(
          ilike(libraryVideos.slug, like),
          ilike(libraryVideos.titleEn, like),
          ilike(libraryVideos.titleHi, like),
        ),
      );
    }
    if (q.afterSlug) conds.push(gt(libraryVideos.slug, q.afterSlug));
    const rows = await this.db
      .select()
      .from(libraryVideos)
      .where(and(...conds))
      .orderBy(asc(libraryVideos.slug))
      .limit(q.limit);
    const views = await this.toViews(this.db, rows);
    const ids = views.map((v) => v.id);
    const jobs = ids.length
      ? await this.db
          .select()
          .from(libraryTranscodeJobs)
          .where(inArray(libraryTranscodeJobs.videoId, ids))
          .orderBy(desc(libraryTranscodeJobs.createdAt))
      : [];
    const latest = new Map<string, TranscodeJobRecord>();
    for (const j of jobs) if (!latest.has(j.videoId)) latest.set(j.videoId, toJob(j));
    return views.map((video) => ({ video, job: latest.get(video.id) ?? null }));
  }

  findVideoById(id: string): Promise<VideoView | null> {
    return this.viewById(this.db, id);
  }

  async latestJob(videoId: string): Promise<TranscodeJobRecord | null> {
    const [j] = await this.db
      .select()
      .from(libraryTranscodeJobs)
      .where(eq(libraryTranscodeJobs.videoId, videoId))
      .orderBy(desc(libraryTranscodeJobs.createdAt))
      .limit(1);
    return j ? toJob(j) : null;
  }

  async createVideoAudited(
    input: VideoInput,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'slug_taken' | 'bad_reference'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(libraryVideos)
          .values({ ...input, createdBy: actorId })
          .returning();
        const after = (await this.viewById(tx, row!.id))!;
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueConstraint(err) === 'library_videos_slug_key')
        return { ok: false, reason: 'slug_taken' };
      if (isFkViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async updateVideoAudited(
    id: string,
    patch: VideoPatch,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'slug_taken' | 'bad_reference' | 'published'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(libraryVideos)
          .where(eq(libraryVideos.id, id))
          .for('update');
        if (!current) return { ok: false as const, reason: 'not_found' as const };
        if (
          patch.slug !== undefined &&
          patch.slug !== current.slug &&
          current.status === 'published'
        ) {
          return { ok: false as const, reason: 'published' as const };
        }
        const before = (await this.toViews(tx, [current]))[0]!;
        await tx.update(libraryVideos).set(strip(patch)).where(eq(libraryVideos.id, id));
        const after = (await this.viewById(tx, id))!;
        await this.insertAudit(tx, actorId, audit(before, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueConstraint(err) === 'library_videos_slug_key')
        return { ok: false, reason: 'slug_taken' };
      if (isFkViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async deleteVideoAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'published'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      if (current.status === 'published')
        return { ok: false as const, reason: 'published' as const };
      const before = (await this.toViews(tx, [current]))[0]!;
      await this.insertAudit(tx, actorId, audit(before, null));
      await tx.delete(libraryVideos).where(eq(libraryVideos.id, id));
      return { ok: true as const, value: before };
    });
  }

  async replaceMarkersAudited(
    id: string,
    markers: MarkerInput[],
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<MarkerRecord[], 'not_found' | 'beyond_duration'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      if (
        current.durationSeconds !== null &&
        lastMarkerMs(markers) > current.durationSeconds * 1000
      ) {
        return { ok: false as const, reason: 'beyond_duration' as const };
      }
      await tx.delete(libraryVideoMarkers).where(eq(libraryVideoMarkers.videoId, id));
      const rows = markers.length
        ? await tx
            .insert(libraryVideoMarkers)
            .values(markers.map((m) => ({ ...m, videoId: id })))
            .returning()
        : [];
      const view = (await this.toViews(tx, [current]))[0]!;
      await this.insertAudit(tx, actorId, audit(view, view));
      return {
        ok: true as const,
        value: rows.map(toMarker).sort((a, b) => a.startMs - b.startMs),
      };
    });
  }

  async setPosterAudited(
    id: string,
    posterKey: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      const before = (await this.toViews(tx, [current]))[0]!;
      await tx.update(libraryVideos).set({ posterKey }).where(eq(libraryVideos.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  async setStreamUidAudited(
    id: string,
    streamUid: string | null,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'uid_taken'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      if (streamUid !== null) {
        const [other] = await tx
          .select({ id: libraryVideos.id })
          .from(libraryVideos)
          .where(and(eq(libraryVideos.streamUid, streamUid), ne(libraryVideos.id, id)))
          .limit(1);
        if (other) return { ok: false as const, reason: 'uid_taken' as const };
      }
      const before = (await this.toViews(tx, [current]))[0]!;
      await tx.update(libraryVideos).set({ streamUid }).where(eq(libraryVideos.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  async requestUploadAudited(
    id: string,
    upload: UploadRequest,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found' | 'invalid_transition'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      if (!(['draft', 'uploading', 'failed'] as VideoStatus[]).includes(current.status)) {
        return { ok: false as const, reason: 'invalid_transition' as const };
      }
      const before = (await this.toViews(tx, [current]))[0]!;
      await tx
        .update(libraryVideos)
        .set({
          status: 'uploading',
          sourceKey: upload.sourceKey,
          sourceContentType: upload.contentType,
          sourceSizeBytes: upload.sizeBytes,
          failureReason: null,
        })
        .where(eq(libraryVideos.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  private async startTranscode(
    id: string,
    from: readonly VideoStatus[],
    actorId: string,
    now: Date,
    audit: AuditBuilder<VideoView>,
  ): Promise<
    SaveResult<{ video: VideoView; job: TranscodeJobRecord }, 'not_found' | 'invalid_transition'>
  > {
    try {
      return await this.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(libraryVideos)
          .where(eq(libraryVideos.id, id))
          .for('update');
        if (!current) return { ok: false as const, reason: 'not_found' as const };
        if (!from.includes(current.status) || !current.sourceKey) {
          return { ok: false as const, reason: 'invalid_transition' as const };
        }
        const before = (await this.toViews(tx, [current]))[0]!;
        await tx
          .update(libraryVideos)
          .set({ status: 'processing', failureReason: null })
          .where(eq(libraryVideos.id, id));
        const [job] = await tx
          .insert(libraryTranscodeJobs)
          .values({
            videoId: id,
            sourceKey: current.sourceKey,
            requestedBy: actorId,
            queuedAt: now,
          })
          .returning();
        const after = (await this.viewById(tx, id))!;
        await this.insertAudit(tx, actorId, audit(before, after));
        return { ok: true as const, value: { video: after, job: toJob(job!) } };
      });
    } catch (err) {
      // library_transcode_jobs_one_open_key: a transcode is already open for this video.
      if (uniqueConstraint(err) === 'library_transcode_jobs_one_open_key') {
        return { ok: false, reason: 'invalid_transition' };
      }
      throw err;
    }
  }

  confirmUploadAudited(id: string, actorId: string, now: Date, audit: AuditBuilder<VideoView>) {
    return this.startTranscode(id, ['uploading'], actorId, now, audit);
  }

  retryTranscodeAudited(id: string, actorId: string, now: Date, audit: AuditBuilder<VideoView>) {
    return this.startTranscode(id, ['failed', 'ready'], actorId, now, audit);
  }

  async rejectUploadAudited(
    id: string,
    reason: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<SaveResult<VideoView, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      const before = (await this.toViews(tx, [current]))[0]!;
      await tx
        .update(libraryVideos)
        .set({
          status: 'draft',
          sourceKey: null,
          sourceContentType: null,
          sourceSizeBytes: null,
          failureReason: reason,
        })
        .where(eq(libraryVideos.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  async setStatusAudited(
    id: string,
    to: 'published' | 'ready',
    allowedFrom: readonly VideoStatus[],
    rules: ((video: VideoView, facts: PublishFacts) => string[]) | null,
    now: Date,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ): Promise<StatusChangeResult> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, id))
        .for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      const before = (await this.toViews(tx, [current]))[0]!;
      if (current.status === to) return { ok: true as const, value: before };
      if (!allowedFrom.includes(current.status)) {
        return { ok: false as const, reason: 'invalid_transition' as const, from: current.status };
      }
      if (rules) {
        const [facts] = await tx
          .select({
            steps: sql<number>`count(*) filter (where ${libraryVideoMarkers.kind} = 'step')::int`,
            last: sql<number>`coalesce(max(greatest(${libraryVideoMarkers.startMs}, coalesce(${libraryVideoMarkers.endMs}, 0))), 0)::int`,
          })
          .from(libraryVideoMarkers)
          .where(eq(libraryVideoMarkers.videoId, id));
        const missing = rules(before, {
          stepMarkerCount: facts?.steps ?? 0,
          lastMarkerMs: facts?.last ?? 0,
        });
        if (missing.length > 0) return { ok: false as const, reason: 'unmet' as const, missing };
      }
      await tx
        .update(libraryVideos)
        .set({ status: to, publishedAt: to === 'published' ? now : null })
        .where(eq(libraryVideos.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  // ===================================================================== jobs (API side)

  async listStaleQueuedJobs(before: Date, limit: number): Promise<TranscodeJobRecord[]> {
    const rows = await this.db
      .select()
      .from(libraryTranscodeJobs)
      .where(
        and(eq(libraryTranscodeJobs.state, 'queued'), lt(libraryTranscodeJobs.queuedAt, before)),
      )
      .orderBy(asc(libraryTranscodeJobs.queuedAt))
      .limit(limit);
    return rows.map(toJob);
  }

  async failStaleRunningJobs(before: Date, reason: string, now: Date): Promise<number> {
    return this.db.transaction(async (tx) => {
      const failed = await tx
        .update(libraryTranscodeJobs)
        .set({ state: 'failed', lastError: reason, finishedAt: now })
        .where(
          and(
            eq(libraryTranscodeJobs.state, 'running'),
            lt(libraryTranscodeJobs.startedAt, before),
          ),
        )
        .returning({ videoId: libraryTranscodeJobs.videoId });
      if (failed.length > 0) {
        await tx
          .update(libraryVideos)
          .set({ status: 'failed', failureReason: reason })
          .where(
            and(
              inArray(
                libraryVideos.id,
                failed.map((f) => f.videoId),
              ),
              eq(libraryVideos.status, 'processing'),
            ),
          );
      }
      return failed.length;
    });
  }

  async listMarkerTargets(): Promise<{ id: string; shouldBePublic: boolean }[]> {
    const rows = await this.db
      .select({ id: libraryVideos.id, status: libraryVideos.status, access: libraryVideos.access })
      .from(libraryVideos)
      .where(sql`${libraryVideos.status} not in ('draft', 'uploading')`)
      .limit(2000);
    return rows.map((r) => ({
      id: r.id,
      shouldBePublic: r.status === 'published' && r.access === 'free',
    }));
  }

  // ===================================================================== transcoder side

  async claimTranscode(input: {
    jobId: string;
    videoId: string;
    now: Date;
  }): Promise<TranscodeClaim> {
    return this.db.transaction(async (tx) => {
      const [job] = await tx
        .select()
        .from(libraryTranscodeJobs)
        .where(eq(libraryTranscodeJobs.id, input.jobId))
        .for('update');
      if (!job || job.videoId !== input.videoId)
        return { ok: false as const, reason: 'not_found' as const };
      if (!(OPEN as readonly string[]).includes(job.state)) {
        return { ok: false as const, reason: 'finished' as const };
      }
      const [video] = await tx
        .select()
        .from(libraryVideos)
        .where(eq(libraryVideos.id, input.videoId))
        .for('update');
      if (!video || video.status !== 'processing') {
        return { ok: false as const, reason: 'superseded' as const };
      }
      const [updated] = await tx
        .update(libraryTranscodeJobs)
        .set({
          state: 'running',
          attempts: job.attempts + 1,
          startedAt: job.startedAt ?? input.now,
        })
        .where(eq(libraryTranscodeJobs.id, input.jobId))
        .returning();
      return {
        ok: true as const,
        job: toJob(updated!),
        video: (await this.toViews(tx, [video]))[0]!,
      };
    });
  }

  async completeTranscode(input: {
    jobId: string;
    videoId: string;
    durationSeconds: number;
    renditions: RenditionRow[];
    now: Date;
  }): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(libraryVideos)
        .set({
          status: 'ready',
          durationSeconds: input.durationSeconds,
          renditions: input.renditions,
          failureReason: null,
        })
        .where(and(eq(libraryVideos.id, input.videoId), eq(libraryVideos.status, 'processing')))
        .returning({ id: libraryVideos.id });
      if (updated.length === 0) return false;
      await tx
        .update(libraryTranscodeJobs)
        .set({ state: 'succeeded', finishedAt: input.now, lastError: null })
        .where(eq(libraryTranscodeJobs.id, input.jobId));
      return true;
    });
  }

  async failTranscode(input: {
    jobId: string;
    videoId: string;
    reason: string;
    final: boolean;
    now: Date;
  }): Promise<void> {
    const reason = input.reason.slice(0, 1000);
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(libraryTranscodeJobs)
        .set(
          input.final
            ? { state: 'failed', lastError: reason, finishedAt: input.now }
            : { state: 'queued', lastError: reason },
        )
        .where(
          and(
            eq(libraryTranscodeJobs.id, input.jobId),
            inArray(libraryTranscodeJobs.state, [...OPEN]),
          ),
        )
        .returning({ id: libraryTranscodeJobs.id });
      if (rows.length > 0 && input.final) {
        await tx
          .update(libraryVideos)
          .set({ status: 'failed', failureReason: reason })
          .where(and(eq(libraryVideos.id, input.videoId), eq(libraryVideos.status, 'processing')));
      }
    });
  }
}

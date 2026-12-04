/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import type { VideoStatus } from '../../../db/schema/library.js';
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

const strip = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
const OPEN = ['queued', 'running'] as const;

interface PujaTypeRef {
  id: string;
  slug: string;
  onlinePublished: boolean;
  samagriKitId: string | null;
}

/** In-memory LibraryRepository with the same semantics as the Drizzle one (tests only). */
export class InMemoryLibraryRepository implements LibraryRepository {
  readonly videos = new Map<string, VideoRecord>();
  readonly markers = new Map<string, MarkerRecord[]>();
  readonly progress = new Map<string, ProgressRecord>(); // `${userId}:${videoId}`
  readonly bookmarks = new Map<string, BookmarkRecord>();
  readonly jobs = new Map<string, TranscodeJobRecord>();
  readonly deities = new Map<string, RefRecord>();
  readonly festivals = new Map<string, RefRecord>();
  readonly pujaTypes = new Map<string, PujaTypeRef>();
  readonly audits: (TxAudit & { actorId: string })[] = [];
  /** Throw from the next audited write (to prove nothing is half-applied). */
  auditFault: Error | null = null;
  now: () => Date = () => new Date();

  // ------------------------------------------------------------------ seeding helpers
  seedDeity(slug: string, nameEn = slug, nameHi = slug): RefRecord {
    const r = { id: randomUUID(), slug, nameEn, nameHi };
    this.deities.set(r.id, r);
    return r;
  }
  seedFestival(slug: string, nameEn = slug, nameHi = slug): RefRecord {
    const r = { id: randomUUID(), slug, nameEn, nameHi };
    this.festivals.set(r.id, r);
    return r;
  }
  seedPujaType(slug: string, opts: Partial<Omit<PujaTypeRef, 'id' | 'slug'>> = {}): PujaTypeRef {
    const r: PujaTypeRef = {
      id: randomUUID(),
      slug,
      onlinePublished: false,
      samagriKitId: null,
      ...opts,
    };
    this.pujaTypes.set(r.id, r);
    return r;
  }
  seedVideo(over: Partial<VideoRecord> & { slug: string }): VideoRecord {
    const t = this.now();
    const v: VideoRecord = {
      id: randomUUID(),
      titleEn: over.slug,
      titleHi: over.slug,
      descriptionEn: null,
      descriptionHi: null,
      deityId: null,
      pujaTypeId: null,
      festivalId: null,
      difficulty: 'beginner',
      access: 'free',
      durationSeconds: null,
      posterKey: null,
      streamUid: null,
      sourceKey: null,
      sourceContentType: null,
      sourceSizeBytes: null,
      renditions: [],
      status: 'draft',
      failureReason: null,
      publishedAt: null,
      createdBy: null,
      createdAt: t,
      updatedAt: t,
      ...over,
    };
    this.videos.set(v.id, v);
    return v;
  }
  seedMarkers(videoId: string, markers: Omit<MarkerRecord, 'id' | 'videoId'>[]): void {
    this.markers.set(
      videoId,
      markers.map((m) => ({ ...m, id: randomUUID(), videoId })),
    );
  }

  // ------------------------------------------------------------------ internals
  private audit(actorId: string, a: TxAudit): void {
    if (this.auditFault) throw this.auditFault;
    this.audits.push({ ...structuredClone(a), actorId });
  }

  private view(v: VideoRecord): VideoView {
    return {
      ...structuredClone(v),
      deity: v.deityId ? (this.deities.get(v.deityId) ?? null) : null,
      pujaTypeSlug: v.pujaTypeId ? (this.pujaTypes.get(v.pujaTypeId)?.slug ?? null) : null,
      festival: v.festivalId ? (this.festivals.get(v.festivalId) ?? null) : null,
    };
  }

  private published(): VideoRecord[] {
    return [...this.videos.values()].filter((v) => v.status === 'published');
  }

  private byRecency(a: VideoRecord, b: VideoRecord): number {
    const d = (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0);
    return d !== 0 ? d : b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
  }

  private refsOk(v: {
    deityId?: string | null;
    pujaTypeId?: string | null;
    festivalId?: string | null;
  }) {
    return (
      (!v.deityId || this.deities.has(v.deityId)) &&
      (!v.pujaTypeId || this.pujaTypes.has(v.pujaTypeId)) &&
      (!v.festivalId || this.festivals.has(v.festivalId))
    );
  }

  private slugTaken(slug: string, exceptId?: string): boolean {
    return [...this.videos.values()].some((v) => v.slug === slug && v.id !== exceptId);
  }

  private openJob(videoId: string): TranscodeJobRecord | undefined {
    return [...this.jobs.values()].find(
      (j) => j.videoId === videoId && (OPEN as readonly string[]).includes(j.state),
    );
  }

  private newJob(
    videoId: string,
    sourceKey: string,
    actorId: string,
    now: Date,
  ): TranscodeJobRecord {
    const job: TranscodeJobRecord = {
      id: randomUUID(),
      videoId,
      state: 'queued',
      attempts: 0,
      lastError: null,
      sourceKey,
      requestedBy: actorId,
      queuedAt: now,
      startedAt: null,
      finishedAt: null,
      createdAt: now,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  // ------------------------------------------------------------------ public
  async listPublished(q: PublishedListQuery): Promise<VideoView[]> {
    const needle = q.search?.toLowerCase();
    const rows = this.published()
      .filter((v) => (q.access ? v.access === q.access : true))
      .filter((v) => (q.difficulty ? v.difficulty === q.difficulty : true))
      .filter((v) => (q.deitySlug ? this.deities.get(v.deityId ?? '')?.slug === q.deitySlug : true))
      .filter((v) =>
        q.pujaSlug ? this.pujaTypes.get(v.pujaTypeId ?? '')?.slug === q.pujaSlug : true,
      )
      .filter((v) =>
        q.festivalSlug ? this.festivals.get(v.festivalId ?? '')?.slug === q.festivalSlug : true,
      )
      .filter((v) =>
        needle
          ? v.titleEn.toLowerCase().includes(needle) || v.titleHi.toLowerCase().includes(needle)
          : true,
      )
      .sort((a, b) => this.byRecency(a, b))
      .filter((v) => {
        if (!q.after) return true;
        const t = v.publishedAt!.getTime();
        const at = q.after.publishedAt.getTime();
        return t < at || (t === at && v.id < q.after.id);
      });
    return rows.slice(0, q.limit).map((v) => this.view(v));
  }

  async findPublishedBySlug(slug: string): Promise<VideoView | null> {
    const v = this.published().find((x) => x.slug === slug);
    return v ? this.view(v) : null;
  }

  async listMarkers(videoId: string): Promise<MarkerRecord[]> {
    return structuredClone(this.markers.get(videoId) ?? []).sort((a, b) => a.startMs - b.startMs);
  }

  async relatedPublished(video: VideoView, limit: number): Promise<VideoView[]> {
    const score = (v: VideoRecord) =>
      (video.pujaTypeId && v.pujaTypeId === video.pujaTypeId ? 2 : 0) +
      (video.deityId && v.deityId === video.deityId ? 1 : 0);
    return this.published()
      .filter((v) => v.id !== video.id)
      .sort((a, b) => score(b) - score(a) || this.byRecency(a, b))
      .slice(0, limit)
      .map((v) => this.view(v));
  }

  async upsellInfo(pujaTypeId: string): Promise<UpsellInfo | null> {
    const p = this.pujaTypes.get(pujaTypeId);
    return p
      ? { pujaTypeSlug: p.slug, onlinePublished: p.onlinePublished, samagriKitId: p.samagriKitId }
      : null;
  }

  // ------------------------------------------------------------------ viewer
  async getProgress(userId: string, videoId: string): Promise<ProgressRecord | null> {
    const p = this.progress.get(`${userId}:${videoId}`);
    return p ? { ...p } : null;
  }

  async upsertProgress(input: {
    userId: string;
    videoId: string;
    positionMs: number;
    durationMs: number;
    completed: boolean;
    now: Date;
  }): Promise<ProgressRecord> {
    const key = `${input.userId}:${input.videoId}`;
    const prev = this.progress.get(key);
    const rec: ProgressRecord = {
      userId: input.userId,
      videoId: input.videoId,
      positionMs: input.positionMs,
      durationMs: input.durationMs,
      completed: (prev?.completed ?? false) || input.completed,
      updatedAt: input.now,
    };
    this.progress.set(key, rec);
    return { ...rec };
  }

  async listContinue(userId: string, limit: number) {
    return [...this.progress.values()]
      .filter((p) => p.userId === userId && !p.completed && p.positionMs > 0)
      .map((p) => ({ p, v: this.videos.get(p.videoId) }))
      .filter((x): x is { p: ProgressRecord; v: VideoRecord } => x.v?.status === 'published')
      .sort((a, b) => b.p.updatedAt.getTime() - a.p.updatedAt.getTime())
      .slice(0, limit)
      .map((x) => ({ video: this.view(x.v), progress: { ...x.p } }));
  }

  async listBookmarks(userId: string, videoId: string): Promise<BookmarkRecord[]> {
    return [...this.bookmarks.values()]
      .filter((b) => b.userId === userId && b.videoId === videoId)
      .sort((a, b) => a.positionMs - b.positionMs || a.createdAt.getTime() - b.createdAt.getTime())
      .map((b) => ({ ...b }));
  }

  async listUserBookmarks(userId: string, limit: number) {
    return [...this.bookmarks.values()]
      .filter((b) => b.userId === userId)
      .map((b) => ({ b, v: this.videos.get(b.videoId) }))
      .filter((x): x is { b: BookmarkRecord; v: VideoRecord } => x.v?.status === 'published')
      .sort((a, b) => b.b.createdAt.getTime() - a.b.createdAt.getTime())
      .slice(0, limit)
      .map((x) => ({ video: this.view(x.v), bookmark: { ...x.b } }));
  }

  async addBookmark(input: {
    userId: string;
    videoId: string;
    positionMs: number;
    label: string | null;
    max: number;
  }): Promise<SaveResult<BookmarkRecord, 'limit'>> {
    const count = [...this.bookmarks.values()].filter((b) => b.userId === input.userId).length;
    if (count >= input.max) return { ok: false, reason: 'limit' };
    const rec: BookmarkRecord = {
      id: randomUUID(),
      userId: input.userId,
      videoId: input.videoId,
      positionMs: input.positionMs,
      label: input.label,
      createdAt: this.now(),
    };
    this.bookmarks.set(rec.id, rec);
    return { ok: true, value: { ...rec } };
  }

  async deleteBookmark(userId: string, videoId: string, bookmarkId: string): Promise<boolean> {
    const b = this.bookmarks.get(bookmarkId);
    if (!b || b.userId !== userId || b.videoId !== videoId) return false;
    this.bookmarks.delete(bookmarkId);
    return true;
  }

  // ------------------------------------------------------------------ admin
  async listAdminVideos(q: AdminListQuery): Promise<AdminVideoListItem[]> {
    const needle = q.q?.toLowerCase();
    return [...this.videos.values()]
      .filter((v) => (q.status ? v.status === q.status : true))
      .filter((v) =>
        needle
          ? v.slug.includes(needle) ||
            v.titleEn.toLowerCase().includes(needle) ||
            v.titleHi.toLowerCase().includes(needle)
          : true,
      )
      .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
      .filter((v) => (q.afterSlug ? v.slug > q.afterSlug : true))
      .slice(0, q.limit)
      .map((v) => ({ video: this.view(v), job: this.latestJobSync(v.id) }));
  }

  private latestJobSync(videoId: string): TranscodeJobRecord | null {
    const all = [...this.jobs.values()]
      .filter((j) => j.videoId === videoId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return all[0] ? { ...all[0] } : null;
  }

  async findVideoById(id: string): Promise<VideoView | null> {
    const v = this.videos.get(id);
    return v ? this.view(v) : null;
  }

  async latestJob(videoId: string): Promise<TranscodeJobRecord | null> {
    return this.latestJobSync(videoId);
  }

  async createVideoAudited(input: VideoInput, actorId: string, audit: AuditBuilder<VideoView>) {
    if (this.slugTaken(input.slug)) return { ok: false, reason: 'slug_taken' } as const;
    if (!this.refsOk(input)) return { ok: false, reason: 'bad_reference' } as const;
    const t = this.now();
    const v = this.seedVideo({ ...input, createdBy: actorId, createdAt: t, updatedAt: t });
    const after = this.view(v);
    try {
      this.audit(actorId, audit(null, after));
    } catch (err) {
      this.videos.delete(v.id);
      throw err;
    }
    return { ok: true, value: after } as const;
  }

  async updateVideoAudited(
    id: string,
    patch: VideoPatch,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    if (patch.slug !== undefined && patch.slug !== v.slug) {
      if (v.status === 'published') return { ok: false, reason: 'published' } as const;
      if (this.slugTaken(patch.slug, id)) return { ok: false, reason: 'slug_taken' } as const;
    }
    if (!this.refsOk(patch)) return { ok: false, reason: 'bad_reference' } as const;
    const before = this.view(v);
    const next = { ...v, ...strip(patch), updatedAt: this.now() };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    return { ok: true, value: after } as const;
  }

  async deleteVideoAudited(id: string, actorId: string, audit: AuditBuilder<VideoView>) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    if (v.status === 'published') return { ok: false, reason: 'published' } as const;
    const before = this.view(v);
    this.audit(actorId, audit(before, null));
    this.videos.delete(id);
    this.markers.delete(id);
    for (const [k, p] of this.progress) if (p.videoId === id) this.progress.delete(k);
    for (const [k, b] of this.bookmarks) if (b.videoId === id) this.bookmarks.delete(k);
    for (const [k, j] of this.jobs) if (j.videoId === id) this.jobs.delete(k);
    return { ok: true, value: before } as const;
  }

  async replaceMarkersAudited(
    id: string,
    markers: MarkerInput[],
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    if (v.durationSeconds !== null && lastMarkerMs(markers) > v.durationSeconds * 1000) {
      return { ok: false, reason: 'beyond_duration' } as const;
    }
    const view = this.view(v);
    this.audit(actorId, audit(view, view));
    const rows = markers.map((m) => ({ ...m, id: randomUUID(), videoId: id }));
    this.markers.set(id, rows);
    return {
      ok: true,
      value: structuredClone(rows).sort((a, b) => a.startMs - b.startMs),
    } as const;
  }

  async setStreamUidAudited(
    id: string,
    streamUid: string | null,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    if (streamUid !== null && [...this.videos.values()].some((o) => o.id !== id && o.streamUid === streamUid)) {
      return { ok: false, reason: 'uid_taken' } as const;
    }
    const before = this.view(v);
    const next = { ...v, streamUid, updatedAt: this.now() };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    return { ok: true, value: after } as const;
  }

  async setPosterAudited(
    id: string,
    posterKey: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    const before = this.view(v);
    const next = { ...v, posterKey, updatedAt: this.now() };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    return { ok: true, value: after } as const;
  }

  async requestUploadAudited(
    id: string,
    upload: UploadRequest,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    if (!(['draft', 'uploading', 'failed'] as VideoStatus[]).includes(v.status)) {
      return { ok: false, reason: 'invalid_transition' } as const;
    }
    const before = this.view(v);
    const next: VideoRecord = {
      ...v,
      status: 'uploading',
      sourceKey: upload.sourceKey,
      sourceContentType: upload.contentType,
      sourceSizeBytes: upload.sizeBytes,
      failureReason: null,
      updatedAt: this.now(),
    };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    return { ok: true, value: after } as const;
  }

  private startTranscode(
    id: string,
    from: readonly VideoStatus[],
    actorId: string,
    now: Date,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    if (!from.includes(v.status) || !v.sourceKey || this.openJob(id)) {
      return { ok: false, reason: 'invalid_transition' } as const;
    }
    const before = this.view(v);
    const next: VideoRecord = { ...v, status: 'processing', failureReason: null, updatedAt: now };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    const job = this.newJob(id, v.sourceKey, actorId, now);
    return { ok: true, value: { video: after, job: { ...job } } } as const;
  }

  async confirmUploadAudited(
    id: string,
    actorId: string,
    now: Date,
    audit: AuditBuilder<VideoView>,
  ) {
    return this.startTranscode(id, ['uploading'], actorId, now, audit);
  }

  async retryTranscodeAudited(
    id: string,
    actorId: string,
    now: Date,
    audit: AuditBuilder<VideoView>,
  ) {
    return this.startTranscode(id, ['failed', 'ready'], actorId, now, audit);
  }

  async rejectUploadAudited(
    id: string,
    reason: string,
    actorId: string,
    audit: AuditBuilder<VideoView>,
  ) {
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' } as const;
    const before = this.view(v);
    const next: VideoRecord = {
      ...v,
      status: 'draft',
      sourceKey: null,
      sourceContentType: null,
      sourceSizeBytes: null,
      failureReason: reason,
      updatedAt: this.now(),
    };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    return { ok: true, value: after } as const;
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
    const v = this.videos.get(id);
    if (!v) return { ok: false, reason: 'not_found' };
    if (v.status === to) return { ok: true, value: this.view(v) };
    if (!allowedFrom.includes(v.status))
      return { ok: false, reason: 'invalid_transition', from: v.status };
    const before = this.view(v);
    if (rules) {
      const ms = this.markers.get(id) ?? [];
      const missing = rules(before, {
        stepMarkerCount: ms.filter((m) => m.kind === 'step').length,
        lastMarkerMs: lastMarkerMs(ms),
      });
      if (missing.length > 0) return { ok: false, reason: 'unmet', missing };
    }
    const next: VideoRecord = {
      ...v,
      status: to,
      publishedAt: to === 'published' ? now : null,
      updatedAt: now,
    };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    this.videos.set(id, next);
    return { ok: true, value: after };
  }

  // ------------------------------------------------------------------ jobs (API side)
  async listStaleQueuedJobs(before: Date, limit: number): Promise<TranscodeJobRecord[]> {
    return [...this.jobs.values()]
      .filter((j) => j.state === 'queued' && j.queuedAt < before)
      .sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime())
      .slice(0, limit)
      .map((j) => ({ ...j }));
  }

  async failStaleRunningJobs(before: Date, reason: string, now: Date): Promise<number> {
    let n = 0;
    for (const j of this.jobs.values()) {
      if (j.state === 'running' && j.startedAt && j.startedAt < before) {
        j.state = 'failed';
        j.lastError = reason;
        j.finishedAt = now;
        const v = this.videos.get(j.videoId);
        if (v && v.status === 'processing') {
          this.videos.set(v.id, { ...v, status: 'failed', failureReason: reason, updatedAt: now });
        }
        n++;
      }
    }
    return n;
  }

  async listMarkerTargets() {
    return [...this.videos.values()].map((v) => ({
      id: v.id,
      shouldBePublic: v.status === 'published' && v.access === 'free',
    }));
  }

  // ------------------------------------------------------------------ transcoder side
  async claimTranscode(input: {
    jobId: string;
    videoId: string;
    now: Date;
  }): Promise<TranscodeClaim> {
    const job = this.jobs.get(input.jobId);
    const v = this.videos.get(input.videoId);
    if (!job || !v || job.videoId !== v.id) return { ok: false, reason: 'not_found' };
    if (!(OPEN as readonly string[]).includes(job.state)) return { ok: false, reason: 'finished' };
    if (v.status !== 'processing') return { ok: false, reason: 'superseded' };
    job.state = 'running';
    job.attempts += 1;
    job.startedAt = job.startedAt ?? input.now;
    return { ok: true, job: { ...job }, video: this.view(v) };
  }

  async completeTranscode(input: {
    jobId: string;
    videoId: string;
    durationSeconds: number;
    renditions: RenditionRow[];
    now: Date;
  }): Promise<boolean> {
    const job = this.jobs.get(input.jobId);
    const v = this.videos.get(input.videoId);
    if (!job || !v || v.status !== 'processing') return false;
    job.state = 'succeeded';
    job.finishedAt = input.now;
    job.lastError = null;
    this.videos.set(v.id, {
      ...v,
      status: 'ready',
      durationSeconds: input.durationSeconds,
      renditions: structuredClone(input.renditions),
      failureReason: null,
      updatedAt: input.now,
    });
    return true;
  }

  async failTranscode(input: {
    jobId: string;
    videoId: string;
    reason: string;
    final: boolean;
    now: Date;
  }): Promise<void> {
    const job = this.jobs.get(input.jobId);
    const v = this.videos.get(input.videoId);
    if (!job || !(OPEN as readonly string[]).includes(job.state)) return;
    job.lastError = input.reason;
    if (!input.final) {
      job.state = 'queued';
      return;
    }
    job.state = 'failed';
    job.finishedAt = input.now;
    if (v && v.status === 'processing') {
      this.videos.set(v.id, {
        ...v,
        status: 'failed',
        failureReason: input.reason,
        updatedAt: input.now,
      });
    }
  }
}

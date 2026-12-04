import { posterUrl, type LibraryConfig } from './library-config.js';
import type {
  BookmarkRecord,
  MarkerRecord,
  ProgressRecord,
  TranscodeJobRecord,
  VideoView,
} from './repositories/records.js';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export interface VideoCard {
  slug: string;
  titleEn: string;
  titleHi: string;
  posterUrl: string | null;
  durationSeconds: number;
  difficulty: VideoView['difficulty'];
  access: VideoView['access'];
  deity?: { slug: string; nameEn: string; nameHi: string };
  pujaTypeSlug?: string;
  festival?: { slug: string; nameEn: string; nameHi: string };
  progress?: { positionMs: number; completed: boolean };
}

const ref = (r: { slug: string; nameEn: string; nameHi: string }) => ({
  slug: r.slug,
  nameEn: r.nameEn,
  nameHi: r.nameHi,
});

export function toCard(v: VideoView, cfg: LibraryConfig, progress?: ProgressRecord): VideoCard {
  return {
    slug: v.slug,
    titleEn: v.titleEn,
    titleHi: v.titleHi,
    posterUrl: posterUrl(cfg, v),
    durationSeconds: v.durationSeconds ?? 0,
    difficulty: v.difficulty,
    access: v.access,
    ...(v.deity ? { deity: ref(v.deity) } : {}),
    ...(v.pujaTypeSlug ? { pujaTypeSlug: v.pujaTypeSlug } : {}),
    ...(v.festival ? { festival: ref(v.festival) } : {}),
    ...(progress
      ? { progress: { positionMs: progress.positionMs, completed: progress.completed } }
      : {}),
  };
}

export interface StepMarkerView {
  id: string;
  startMs: number;
  endMs?: number;
  titleEn: string;
  titleHi: string;
}
export interface MantraMarkerView {
  id: string;
  startMs: number;
  endMs: number;
  textHi: string;
  textEn?: string;
  transliteration?: string;
}

/** Markers split by kind, ordered by start (ids are the stored ids). Optional fields are absent when empty. */
export function toMarkerViews(markers: readonly MarkerRecord[]): {
  steps: StepMarkerView[];
  mantras: MantraMarkerView[];
} {
  const sorted = [...markers].sort((a, b) => a.startMs - b.startMs);
  return {
    steps: sorted
      .filter((m) => m.kind === 'step')
      .map((m) => ({
        id: m.id,
        startMs: m.startMs,
        ...(m.endMs !== null ? { endMs: m.endMs } : {}),
        titleEn: m.titleEn ?? '',
        titleHi: m.titleHi ?? '',
      })),
    mantras: sorted
      .filter((m) => m.kind === 'mantra')
      .map((m) => ({
        id: m.id,
        startMs: m.startMs,
        endMs: m.endMs ?? m.startMs,
        textHi: m.textHi ?? '',
        ...(m.textEn ? { textEn: m.textEn } : {}),
        ...(m.transliteration ? { transliteration: m.transliteration } : {}),
      })),
  };
}

export const toBookmarkView = (b: BookmarkRecord) => ({
  id: b.id,
  positionMs: b.positionMs,
  label: b.label,
  createdAt: b.createdAt.toISOString(),
});

export const toProgressView = (p: ProgressRecord | null) =>
  p
    ? {
        positionMs: p.positionMs,
        durationMs: p.durationMs,
        completed: p.completed,
        updatedAt: p.updatedAt.toISOString(),
      }
    : { positionMs: 0, durationMs: 0, completed: false, updatedAt: null };

export function toAdminVideo(v: VideoView, job: TranscodeJobRecord | null, cfg: LibraryConfig) {
  return {
    id: v.id,
    slug: v.slug,
    status: v.status,
    titleEn: v.titleEn,
    titleHi: v.titleHi,
    descriptionEn: v.descriptionEn,
    descriptionHi: v.descriptionHi,
    deityId: v.deityId,
    pujaTypeId: v.pujaTypeId,
    festivalId: v.festivalId,
    difficulty: v.difficulty,
    access: v.access,
    durationSeconds: v.durationSeconds,
    posterKey: v.posterKey,
    posterUrl: posterUrl(cfg, v),
    streamLinked: v.streamUid !== null,
    sourceSizeBytes: v.sourceSizeBytes,
    sourceContentType: v.sourceContentType,
    renditions: v.renditions,
    failureReason: v.failureReason,
    publishedAt: iso(v.publishedAt),
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
    transcode: job
      ? {
          jobId: job.id,
          state: job.state,
          attempts: job.attempts,
          lastError: job.lastError,
          queuedAt: job.queuedAt.toISOString(),
          startedAt: iso(job.startedAt),
          finishedAt: iso(job.finishedAt),
        }
      : null,
  };
}
export type AdminVideoView = ReturnType<typeof toAdminVideo>;

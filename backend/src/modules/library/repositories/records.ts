import type {
  MarkerKind,
  RenditionRow,
  TranscodeState,
  VideoAccess,
  VideoDifficulty,
  VideoStatus,
} from '../../../db/schema/library.js';

export type { TxAudit } from '../../pandits/repositories/records.js';
export type { RenditionRow };

export interface RefRecord {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
}

export interface VideoRecord {
  id: string;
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
  durationSeconds: number | null;
  posterKey: string | null;
  /** Cloudflare Stream video uid (Phase 12e), null = served from R2 only. */
  streamUid: string | null;
  sourceKey: string | null;
  sourceContentType: string | null;
  sourceSizeBytes: number | null;
  renditions: RenditionRow[];
  status: VideoStatus;
  failureReason: string | null;
  publishedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A video with its catalog references resolved (deity, puja type slug, festival). */
export interface VideoView extends VideoRecord {
  deity: RefRecord | null;
  pujaTypeSlug: string | null;
  festival: RefRecord | null;
}

export interface MarkerRecord {
  id: string;
  videoId: string;
  kind: MarkerKind;
  startMs: number;
  endMs: number | null;
  textHi: string | null;
  textEn: string | null;
  transliteration: string | null;
  titleHi: string | null;
  titleEn: string | null;
}

/** What `PUT .../markers` stores (ids are generated). */
export interface MarkerInput {
  kind: MarkerKind;
  startMs: number;
  endMs: number | null;
  textHi: string | null;
  textEn: string | null;
  transliteration: string | null;
  titleHi: string | null;
  titleEn: string | null;
}

export interface ProgressRecord {
  userId: string;
  videoId: string;
  positionMs: number;
  durationMs: number;
  completed: boolean;
  updatedAt: Date;
}

export interface BookmarkRecord {
  id: string;
  userId: string;
  videoId: string;
  positionMs: number;
  label: string | null;
  createdAt: Date;
}

export interface TranscodeJobRecord {
  id: string;
  videoId: string;
  state: TranscodeState;
  attempts: number;
  lastError: string | null;
  sourceKey: string;
  requestedBy: string | null;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export interface AdminVideoListItem {
  video: VideoView;
  job: TranscodeJobRecord | null;
}

export interface UpsellInfo {
  pujaTypeSlug: string;
  /** The puja type is published AND has an online mode. */
  onlinePublished: boolean;
  samagriKitId: string | null;
}

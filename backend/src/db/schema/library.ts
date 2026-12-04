import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { deities, festivals, pujaTypes } from './catalog.js';
import { users } from './users.js';

/**
 * Phase 8b: the recorded library (docs/PHASE8_CONTRACT.md, decisions 6-10, 14). 0017_library.sql mirrors it (checks,
 * partial indexes, the generated search column, RLS live in the migration).
 */
export const VIDEO_STATUSES = [
  'draft',
  'uploading',
  'processing',
  'ready',
  'published',
  'failed',
  'archived',
] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];
export const VIDEO_DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;
export type VideoDifficulty = (typeof VIDEO_DIFFICULTIES)[number];
export const VIDEO_ACCESS = ['free', 'premium'] as const;
export type VideoAccess = (typeof VIDEO_ACCESS)[number];
export const MARKER_KINDS = ['mantra', 'step'] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];
export const TRANSCODE_STATES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type TranscodeState = (typeof TRANSCODE_STATES)[number];

/** One produced HLS rendition (kept on the video row; the master playlist in R2 is the source of truth for playback). */
export interface RenditionRow {
  name: string;
  height: number;
  width: number;
  videoBitrate: number;
  bandwidth: number;
}

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const SLUG_RE = '^[a-z0-9]+(-[a-z0-9]+)*$';

export const libraryVideos = pgTable(
  'library_videos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    titleEn: text('title_en').notNull(),
    titleHi: text('title_hi').notNull(),
    descriptionEn: text('description_en'),
    descriptionHi: text('description_hi'),
    deityId: uuid('deity_id').references(() => deities.id, { onDelete: 'restrict' }),
    pujaTypeId: uuid('puja_type_id').references(() => pujaTypes.id, { onDelete: 'restrict' }),
    festivalId: uuid('festival_id').references(() => festivals.id, { onDelete: 'restrict' }),
    difficulty: text('difficulty').$type<VideoDifficulty>().notNull().default('beginner'),
    access: text('access').$type<VideoAccess>().notNull().default('premium'),
    durationSeconds: integer('duration_seconds'),
    posterKey: text('poster_key'),
    /** Phase 12e: Cloudflare Stream video uid. When set (and Stream playback is on) a premium video is served from Stream. */
    streamUid: text('stream_uid'),
    /** `library-src/<id>/source.<ext>` (server generated, private, never served). */
    sourceKey: text('source_key'),
    sourceContentType: text('source_content_type'),
    sourceSizeBytes: bigint('source_size_bytes', { mode: 'number' }),
    renditions: jsonb('renditions').$type<RenditionRow[]>().notNull().default([]),
    status: text('status').$type<VideoStatus>().notNull().default('draft'),
    failureReason: text('failure_reason'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('library_videos_slug_key').on(t.slug),
    uniqueIndex('library_videos_stream_uid_key').on(t.streamUid).where(sql`${t.streamUid} is not null`),
    check('library_videos_stream_uid_check', sql`${t.streamUid} is null or ${t.streamUid} ~ '^[a-f0-9]{32}$'`),
    check('library_videos_slug_check', sql`${t.slug} ~ ${SLUG_RE}`),
    check('library_videos_status_check', sql`${t.status} in (${inList(VIDEO_STATUSES)})`),
    check(
      'library_videos_difficulty_check',
      sql`${t.difficulty} in (${inList(VIDEO_DIFFICULTIES)})`,
    ),
    check('library_videos_access_check', sql`${t.access} in (${inList(VIDEO_ACCESS)})`),
    index('library_videos_list_idx').on(t.status, t.access, t.publishedAt),
    index('library_videos_deity_idx').on(t.status, t.deityId),
    index('library_videos_puja_idx').on(t.status, t.pujaTypeId),
    index('library_videos_festival_idx').on(t.status, t.festivalId),
  ],
);
export type LibraryVideoRow = typeof libraryVideos.$inferSelect;

export const libraryVideoMarkers = pgTable(
  'library_video_markers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    videoId: uuid('video_id')
      .notNull()
      .references(() => libraryVideos.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<MarkerKind>().notNull(),
    startMs: integer('start_ms').notNull(),
    endMs: integer('end_ms'),
    textHi: text('text_hi'),
    textEn: text('text_en'),
    transliteration: text('transliteration'),
    titleHi: text('title_hi'),
    titleEn: text('title_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('library_video_markers_video_idx').on(t.videoId, t.kind, t.startMs),
    check('library_video_markers_kind_check', sql`${t.kind} in (${inList(MARKER_KINDS)})`),
  ],
);
export type LibraryMarkerRow = typeof libraryVideoMarkers.$inferSelect;

export const libraryProgress = pgTable(
  'library_progress',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    videoId: uuid('video_id')
      .notNull()
      .references(() => libraryVideos.id, { onDelete: 'cascade' }),
    positionMs: integer('position_ms').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    completed: boolean('completed').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.videoId], name: 'library_progress_pkey' }),
    index('library_progress_user_idx').on(t.userId, t.updatedAt),
  ],
);

export const libraryBookmarks = pgTable(
  'library_bookmarks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    videoId: uuid('video_id')
      .notNull()
      .references(() => libraryVideos.id, { onDelete: 'cascade' }),
    positionMs: integer('position_ms').notNull(),
    label: text('label'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('library_bookmarks_user_video_idx').on(t.userId, t.videoId, t.positionMs),
    index('library_bookmarks_user_idx').on(t.userId, t.createdAt),
  ],
);

export const libraryTranscodeJobs = pgTable(
  'library_transcode_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    videoId: uuid('video_id')
      .notNull()
      .references(() => libraryVideos.id, { onDelete: 'cascade' }),
    state: text('state').$type<TranscodeState>().notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    sourceKey: text('source_key').notNull(),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('library_transcode_jobs_video_idx').on(t.videoId, t.createdAt),
    check('library_transcode_jobs_state_check', sql`${t.state} in (${inList(TRANSCODE_STATES)})`),
  ],
);
export type LibraryTranscodeJobRow = typeof libraryTranscodeJobs.$inferSelect;

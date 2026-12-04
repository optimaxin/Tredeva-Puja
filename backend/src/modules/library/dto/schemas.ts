import { z } from 'zod';
import {
  MARKER_KINDS,
  VIDEO_ACCESS,
  VIDEO_DIFFICULTIES,
  VIDEO_STATUSES,
} from '../../../db/schema/library.js';
import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT, MAX_MARKERS, SEARCH_MAX_CHARS } from '../constants.js';

// ----------------------------------------------------------------- shared
export const idParamSchema = z.uuid();
export const slugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lower-case letters, digits and single hyphens');
export const bookmarkParamsSchema = z.strictObject({ slug: slugSchema, bookmarkId: z.uuid() });

const MAX_MS = 86_400_000;
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));
const ms = z.number().int().min(0).max(MAX_MS);

// ----------------------------------------------------------------- public views
const refSchema = z.object({ slug: z.string(), nameEn: z.string(), nameHi: z.string() });
export const videoCardSchema = z.object({
  slug: z.string(),
  titleEn: z.string(),
  titleHi: z.string(),
  posterUrl: z.string().nullable(),
  durationSeconds: z.number().int(),
  difficulty: z.enum(VIDEO_DIFFICULTIES),
  access: z.enum(VIDEO_ACCESS),
  deity: refSchema.optional(),
  pujaTypeSlug: z.string().optional(),
  festival: refSchema.optional(),
  progress: z.object({ positionMs: z.number().int(), completed: z.boolean() }).optional(),
});
const stepMarkerViewSchema = z.object({
  id: z.uuid(),
  startMs: z.number().int(),
  endMs: z.number().int().optional(),
  titleEn: z.string(),
  titleHi: z.string(),
});
const mantraMarkerViewSchema = z.object({
  id: z.uuid(),
  startMs: z.number().int(),
  endMs: z.number().int(),
  textHi: z.string(),
  textEn: z.string().optional(),
  transliteration: z.string().optional(),
});
export const videoDetailSchema = videoCardSchema.extend({
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  publishedAt: z.string().optional(),
  markers: z.object({
    steps: z.array(stepMarkerViewSchema),
    mantras: z.array(mantraMarkerViewSchema),
  }),
});
export const videoListSchema = z.object({
  items: z.array(videoCardSchema),
  nextCursor: z.string().nullable(),
});
export const relatedSchema = z.object({
  items: z.array(videoCardSchema),
  upsell: z.object({
    bookLive: z.object({ pujaTypeSlug: z.string() }).optional(),
    samagri: z.object({ pujaTypeSlug: z.string() }).optional(),
  }),
});
export const playbackSchema = z.object({
  hlsUrl: z.string(),
  expiresAt: z.string().nullable(),
  access: z.enum(VIDEO_ACCESS),
  startPositionMs: z.number().int(),
  /** Who serves the stream. `stream` carries the separate token when the provider uses one (Cloudflare Stream). */
  provider: z.enum(['r2', 'cloudflare-stream']),
  stream: z.object({ token: z.string() }).nullable(),
});
export const streamTokenSchema = z.object({
  provider: z.literal('cloudflare-stream'),
  token: z.string(),
  hlsUrl: z.string(),
  expiresAt: z.string(),
});
export const linkStreamBodySchema = z.strictObject({
  /** The Cloudflare Stream video uid (32 hex), or null to unlink. */
  streamUid: z.string().regex(/^[a-f0-9]{32}$/, 'a Cloudflare Stream video uid').nullable(),
});
export type LinkStreamBody = z.infer<typeof linkStreamBodySchema>;
export const progressViewSchema = z.object({
  positionMs: z.number().int(),
  durationMs: z.number().int(),
  completed: z.boolean(),
  updatedAt: z.string().nullable(),
});
export const bookmarkViewSchema = z.object({
  id: z.uuid(),
  positionMs: z.number().int(),
  label: z.string().nullable(),
  createdAt: z.string(),
});
export const bookmarkListSchema = z.object({ items: z.array(bookmarkViewSchema) });
export const continueListSchema = z.object({ items: z.array(videoCardSchema) });
export const myBookmarkListSchema = z.object({
  items: z.array(z.object({ video: videoCardSchema, bookmark: bookmarkViewSchema })),
});

// ----------------------------------------------------------------- public / viewer inputs
export const listQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(SEARCH_MAX_CHARS).optional(),
  deity: slugSchema.optional(),
  puja: slugSchema.optional(),
  festival: slugSchema.optional(),
  difficulty: z.enum(VIDEO_DIFFICULTIES).optional(),
  access: z.enum(VIDEO_ACCESS).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).default(LIST_DEFAULT_LIMIT),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const playbackBodySchema = z.strictObject({}).optional();
export const progressBodySchema = z.strictObject({ positionMs: ms, durationMs: ms });
export type ProgressBody = z.infer<typeof progressBodySchema>;
export const bookmarkBodySchema = z.strictObject({
  positionMs: ms,
  label: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => (v === undefined || v === '' ? null : v)),
});
export type BookmarkBody = z.infer<typeof bookmarkBodySchema>;

// ----------------------------------------------------------------- admin inputs
const videoFields = {
  slug: slugSchema.max(80),
  titleEn: text(200),
  titleHi: text(200),
  descriptionEn: optionalText(5000),
  descriptionHi: optionalText(5000),
  deityId: z.uuid().nullable(),
  pujaTypeId: z.uuid().nullable(),
  festivalId: z.uuid().nullable(),
  difficulty: z.enum(VIDEO_DIFFICULTIES),
  access: z.enum(VIDEO_ACCESS),
};
export const createVideoSchema = z.strictObject({
  /** Optional: the server derives a unique slug from `titleEn` when it is absent. */
  slug: videoFields.slug.optional(),
  titleEn: videoFields.titleEn,
  titleHi: videoFields.titleHi,
  descriptionEn: videoFields.descriptionEn.optional().default(null),
  descriptionHi: videoFields.descriptionHi.optional().default(null),
  deityId: videoFields.deityId.optional().default(null),
  pujaTypeId: videoFields.pujaTypeId.optional().default(null),
  festivalId: videoFields.festivalId.optional().default(null),
  difficulty: videoFields.difficulty.optional().default('beginner'),
  access: videoFields.access.optional().default('premium'),
});
export type CreateVideoInput = z.infer<typeof createVideoSchema>;
export const updateVideoSchema = z
  .strictObject({
    slug: videoFields.slug.optional(),
    titleEn: videoFields.titleEn.optional(),
    titleHi: videoFields.titleHi.optional(),
    descriptionEn: videoFields.descriptionEn.optional(),
    descriptionHi: videoFields.descriptionHi.optional(),
    deityId: videoFields.deityId.optional(),
    pujaTypeId: videoFields.pujaTypeId.optional(),
    festivalId: videoFields.festivalId.optional(),
    difficulty: videoFields.difficulty.optional(),
    access: videoFields.access.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Send at least one field to change' });
export type UpdateVideoInput = z.infer<typeof updateVideoSchema>;

export const adminListQuerySchema = z.strictObject({
  status: z.enum(VIDEO_STATUSES).optional(),
  q: z.string().trim().min(1).max(SEARCH_MAX_CHARS).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminListQueryInput = z.infer<typeof adminListQuerySchema>;

// The type and size are judged by the service (415 UPLOAD_TYPE_UNSUPPORTED, 413 UPLOAD_TOO_LARGE), not by the schema.
export const uploadUrlBodySchema = z.strictObject({
  contentType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().min(1),
});
export type UploadUrlBody = z.infer<typeof uploadUrlBodySchema>;

const mantraMarkerSchema = z.strictObject({
  kind: z.literal('mantra'),
  startMs: ms,
  endMs: ms,
  textHi: text(1000),
  textEn: optionalText(1000).optional().default(null),
  transliteration: optionalText(1000).optional().default(null),
});
const stepMarkerSchema = z.strictObject({
  kind: z.literal('step'),
  startMs: ms,
  endMs: ms.nullable().optional().default(null),
  titleHi: text(200),
  titleEn: text(200),
});
export const markerInputSchema = z.discriminatedUnion('kind', [
  mantraMarkerSchema,
  stepMarkerSchema,
]);
export const markersBodySchema = z.strictObject({
  markers: z.array(markerInputSchema).max(MAX_MARKERS),
});
export type MarkersBody = z.infer<typeof markersBodySchema>;
export { MARKER_KINDS };

// ----------------------------------------------------------------- admin views
export const adminVideoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  status: z.enum(VIDEO_STATUSES),
  titleEn: z.string(),
  titleHi: z.string(),
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  deityId: z.uuid().nullable(),
  pujaTypeId: z.uuid().nullable(),
  festivalId: z.uuid().nullable(),
  difficulty: z.enum(VIDEO_DIFFICULTIES),
  access: z.enum(VIDEO_ACCESS),
  durationSeconds: z.number().int().nullable(),
  posterKey: z.string().nullable(),
  posterUrl: z.string().nullable(),
  /** True once a Cloudflare Stream uid is linked (the uid itself is never returned). */
  streamLinked: z.boolean(),
  sourceSizeBytes: z.number().nullable(),
  sourceContentType: z.string().nullable(),
  renditions: z.array(
    z.object({ name: z.string(), height: z.number(), width: z.number() }).loose(),
  ),
  failureReason: z.string().nullable(),
  publishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  transcode: z
    .object({
      jobId: z.uuid(),
      state: z.string(),
      attempts: z.number().int(),
      lastError: z.string().nullable(),
      queuedAt: z.string(),
      startedAt: z.string().nullable(),
      finishedAt: z.string().nullable(),
    })
    .nullable(),
});
export const adminVideoListSchema = z.object({
  items: z.array(adminVideoSchema),
  nextCursor: z.string().nullable(),
});
export const adminMarkersSchema = z.object({
  steps: z.array(stepMarkerViewSchema),
  mantras: z.array(mantraMarkerViewSchema),
});
export const adminVideoDetailSchema = adminVideoSchema.extend({ markers: adminMarkersSchema });
export const uploadUrlResultSchema = z.object({
  url: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.string(),
  maxBytes: z.number().int(),
});
export const posterResultSchema = z.object({
  posterKey: z.string(),
  posterUrl: z.string().nullable(),
});
export const previewSchema = z.object({ hlsUrl: z.string(), expiresAt: z.string() });

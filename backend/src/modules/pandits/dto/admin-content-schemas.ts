import { z } from 'zod';
import { POLICY_KINDS } from '../../../db/schema/pandit-enums.js';

export const MAX_QUIZ_QUESTIONS = 30;
export const MIN_QUIZ_OPTIONS = 2;
export const MAX_QUIZ_OPTIONS = 6;

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));

const localized = (max: number) => z.strictObject({ en: text(max), hi: text(max).optional() });

export const quizQuestionSchema = z
  .strictObject({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'letters, digits, - and _ only (max 40)'),
    text: localized(500),
    options: z.array(localized(200)).min(MIN_QUIZ_OPTIONS).max(MAX_QUIZ_OPTIONS),
    correctIndex: z.number().int().min(0),
  })
  .superRefine((q, ctx) => {
    if (q.correctIndex >= q.options.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['correctIndex'],
        message: `must be one of the ${q.options.length} options (0..${q.options.length - 1})`,
      });
    }
  });

/** null = video-only module; otherwise 1..30 questions with unique ids. */
export const quizSchema = z
  .array(quizQuestionSchema)
  .min(1)
  .max(MAX_QUIZ_QUESTIONS)
  .superRefine((qs, ctx) => {
    const seen = new Set<string>();
    qs.forEach((q, i) => {
      if (seen.has(q.id)) {
        ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'question ids must be unique' });
      }
      seen.add(q.id);
    });
  })
  .nullable();

const httpsUrl = z
  .url()
  .max(500)
  .refine((u) => u.startsWith('https://'), 'must be an https URL');

const moduleFields = {
  slug: z.string().regex(/^[a-z0-9-]{3,60}$/, 'lowercase letters, digits and - (3..60)'),
  titleEn: text(160),
  titleHi: optionalText(160),
  descriptionEn: optionalText(1000),
  descriptionHi: optionalText(1000),
  videoUrl: httpsUrl,
  required: z.boolean(),
  position: z.number().int().min(0).max(1000),
  passPercent: z.number().int().min(1).max(100),
  quiz: quizSchema,
};

export const createModuleSchema = z.strictObject({
  slug: moduleFields.slug,
  titleEn: moduleFields.titleEn,
  titleHi: moduleFields.titleHi.default(null),
  descriptionEn: moduleFields.descriptionEn.default(null),
  descriptionHi: moduleFields.descriptionHi.default(null),
  videoUrl: moduleFields.videoUrl,
  required: moduleFields.required.default(true),
  position: moduleFields.position.default(0),
  passPercent: moduleFields.passPercent.default(70),
  quiz: moduleFields.quiz.default(null),
});
export type CreateModuleInput = z.output<typeof createModuleSchema>;

export const updateModuleSchema = z
  .strictObject({
    slug: moduleFields.slug.optional(),
    titleEn: moduleFields.titleEn.optional(),
    titleHi: moduleFields.titleHi.optional(),
    descriptionEn: moduleFields.descriptionEn.optional(),
    descriptionHi: moduleFields.descriptionHi.optional(),
    videoUrl: moduleFields.videoUrl.optional(),
    required: moduleFields.required.optional(),
    position: moduleFields.position.optional(),
    passPercent: moduleFields.passPercent.optional(),
    quiz: moduleFields.quiz.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });
export type UpdateModuleInput = z.output<typeof updateModuleSchema>;

export const createPolicySchema = z.strictObject({
  kind: z.enum(POLICY_KINDS),
  titleEn: text(160),
  titleHi: optionalText(160).default(null),
  bodyEn: z.string().trim().min(1).max(50_000),
  bodyHi: optionalText(50_000).default(null),
  required: z.boolean().default(true),
});
export type CreatePolicyInput = z.output<typeof createPolicySchema>;

// --------------------------------------------------------------- responses (OpenAPI docs)

const localizedOut = z.object({ en: z.string(), hi: z.string().optional() });

export const adminTrainingModuleSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  titleEn: z.string(),
  titleHi: z.string().nullable(),
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  videoUrl: z.string(),
  required: z.boolean(),
  position: z.number().int(),
  passPercent: z.number().int(),
  /** WITH the correct answers: admin only. */
  quiz: z
    .array(
      z.object({
        id: z.string(),
        text: localizedOut,
        options: z.array(localizedOut),
        correctIndex: z.number().int(),
      }),
    )
    .nullable(),
});
export type AdminTrainingModule = z.infer<typeof adminTrainingModuleSchema>;
export const adminTrainingListSchema = z.object({ items: z.array(adminTrainingModuleSchema) });

export const adminPolicySchema = z.object({
  id: z.uuid(),
  kind: z.enum(POLICY_KINDS),
  version: z.number().int(),
  titleEn: z.string(),
  titleHi: z.string().nullable(),
  bodyEn: z.string(),
  bodyHi: z.string().nullable(),
  required: z.boolean(),
  effectiveAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type AdminPolicy = z.infer<typeof adminPolicySchema>;
export const adminPolicyListSchema = z.object({ items: z.array(adminPolicySchema) });

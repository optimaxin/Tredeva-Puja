import { z } from 'zod';
import { REVIEW_CALL_STATUSES, REVIEW_STATUSES } from '../../../db/schema/reviews.js';
import { REVIEW_TAG_KEYS } from '../constants.js';

export const idParamSchema = z.uuid();

export const createReviewSchema = z.strictObject({
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.enum(REVIEW_TAG_KEYS)).max(10).default([]),
  text: z.string().trim().min(1).max(1000).optional(),
});
export type CreateReviewBody = z.infer<typeof createReviewSchema>;

const pageFields = {
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};
export const publicReviewsQuerySchema = z.strictObject({ ...pageFields });
export type PublicReviewsQuery = z.infer<typeof publicReviewsQuerySchema>;

export const adminReviewsQuerySchema = z.strictObject({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  status: z.enum(REVIEW_STATUSES).optional(),
  panditId: z.uuid().optional(),
  ...pageFields,
});
export type AdminReviewsQuery = z.infer<typeof adminReviewsQuerySchema>;

export const reasonBodySchema = z.strictObject({ reason: z.string().trim().min(1).max(500) });
export type ReasonBody = z.infer<typeof reasonBodySchema>;
/** Restore needs no reason. */
export const optionalReasonBodySchema = z.preprocess(
  (v) => v ?? {},
  z.strictObject({ reason: z.string().trim().min(1).max(500).optional() }),
);

export const configBodySchema = z.strictObject({ creditPoints: z.number().int().min(0).max(100000) });
export type ConfigBody = z.infer<typeof configBodySchema>;

export const scriptBodySchema = z.strictObject({
  textEn: z.string().trim().min(1).max(5000),
  textHi: z.string().trim().min(1).max(5000),
});
export type ScriptBody = z.infer<typeof scriptBodySchema>;

export const callsQuerySchema = z.strictObject({
  status: z.enum(REVIEW_CALL_STATUSES).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  /** `me` or a user id. */
  assignee: z.union([z.literal('me'), z.uuid()]).optional(),
  ...pageFields,
});
export type CallsQuery = z.infer<typeof callsQuerySchema>;

export const outcomeBodySchema = z
  .strictObject({
    reached: z.boolean(),
    satisfaction: z.number().int().min(1).max(5).optional(),
    onTime: z.boolean().optional(),
    contactSharedOffPlatform: z.boolean().optional(),
    askedExtraMoney: z.boolean().optional(),
    qualityConcerns: z.string().trim().max(1000).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine(
    (b) =>
      !b.reached ||
      (b.satisfaction !== undefined &&
        b.onTime !== undefined &&
        b.contactSharedOffPlatform !== undefined &&
        b.askedExtraMoney !== undefined),
    { message: 'a reached call needs satisfaction, onTime, contactSharedOffPlatform and askedExtraMoney' },
  );
export type OutcomeBody = z.infer<typeof outcomeBodySchema>;

// ------------------------------------------------------------------ responses (OpenAPI only)
export const reviewViewSchema = z.object({
  id: z.string(),
  bookingId: z.string(),
  rating: z.number(),
  tags: z.array(z.string()),
  text: z.string().nullable(),
  status: z.enum(REVIEW_STATUSES),
  createdAt: z.string(),
});

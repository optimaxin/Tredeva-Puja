import { z } from 'zod';
import { TRUST_FLAG_KINDS, TRUST_FLAG_STATUSES, TRUST_SEVERITIES } from '../../../db/schema/realtime.js';

export const flagIdSchema = z.uuid();

export const flagListQuerySchema = z.strictObject({
  status: z.enum(TRUST_FLAG_STATUSES).optional(),
  kind: z.enum(TRUST_FLAG_KINDS).optional(),
  /** A pandit profile id: flags about that pandit. */
  subject: z.uuid().optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type FlagListQuery = z.infer<typeof flagListQuerySchema>;

export const resolveFlagSchema = z.strictObject({
  status: z.enum(['reviewed', 'dismissed']),
  note: z.string().trim().min(1).max(500).optional(),
});
export type ResolveFlagBody = z.infer<typeof resolveFlagSchema>;

export const trustFlagSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid().nullable(),
  bookingCode: z.string().nullable(),
  subjectPanditId: z.uuid().nullable(),
  userId: z.uuid(),
  messageId: z.uuid().nullable(),
  kind: z.enum(TRUST_FLAG_KINDS),
  severity: z.enum(TRUST_SEVERITIES),
  evidence: z.record(z.string(), z.unknown()),
  status: z.enum(TRUST_FLAG_STATUSES),
  reviewedBy: z.uuid().nullable(),
  reviewedAt: z.string().nullable(),
  reviewNote: z.string().nullable(),
  createdAt: z.string(),
});
export type TrustFlagView = z.infer<typeof trustFlagSchema>;

export const trustFlagListSchema = z.object({
  items: z.array(trustFlagSchema),
  nextCursor: z.string().nullable(),
});

export const trustFlagDetailSchema = trustFlagSchema.extend({
  message: z
    .object({
      id: z.uuid(),
      senderRole: z.enum(['customer', 'pandit']),
      /** The decrypted ORIGINAL. Null once the body was purged. */
      body: z.string().nullable(),
      createdAt: z.string(),
      purged: z.boolean(),
    })
    .nullable(),
});
export type TrustFlagDetail = z.infer<typeof trustFlagDetailSchema>;

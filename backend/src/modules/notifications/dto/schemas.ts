import { z } from 'zod';
import { PUSH_PLATFORMS } from '../../../db/schema/dispatch.js';
import { NOTIFICATIONS_DEFAULT_LIMIT, NOTIFICATIONS_MAX_LIMIT } from '../constants.js';

export const idParamSchema = z.uuid();

export const pushTokenBodySchema = z.strictObject({
  token: z.string().trim().min(20).max(4096),
  platform: z.enum(PUSH_PLATFORMS),
});
export type PushTokenBody = z.infer<typeof pushTokenBodySchema>;

export const pushTokenDeleteSchema = z.strictObject({
  token: z.string().trim().min(20).max(4096),
});

export const notificationListQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(NOTIFICATIONS_MAX_LIMIT)
    .default(NOTIFICATIONS_DEFAULT_LIMIT),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const notificationSchema = z.object({
  id: z.uuid(),
  template: z.string(),
  title: z.string(),
  body: z.string(),
  data: z.record(z.string(), z.unknown()),
  priority: z.enum(['urgent', 'normal', 'low']),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  nextCursor: z.string().nullable(),
  unread: z.number().int(),
});

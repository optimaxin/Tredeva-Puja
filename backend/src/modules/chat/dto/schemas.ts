import { z } from 'zod';

export const CHAT_BODY_MAX = 1000;

const bodyText = z
  .string()
  .min(1)
  .max(CHAT_BODY_MAX)
  .refine((s) => s.trim().length > 0, 'message is empty');

/** HTTP fallback body. `clientId` makes a retry return the stored message instead of a duplicate. */
export const sendMessageSchema = z.strictObject({
  body: bodyText,
  clientId: z.string().min(1).max(80).optional(),
});
export type SendMessageBody = z.infer<typeof sendMessageSchema>;

/** `chat.send` over the socket. */
export const chatSendEventSchema = z.strictObject({
  bookingId: z.uuid(),
  body: bodyText,
  clientId: z.string().min(1).max(80),
});

export const bookingIdParamSchema = z.uuid();

export const messageListQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

export const chatMessageSchema = z.object({
  id: z.uuid(),
  bookingId: z.uuid(),
  senderRole: z.enum(['customer', 'pandit']),
  body: z.string().nullable(),
  flagged: z.boolean(),
  masked: z.boolean(),
  createdAt: z.string(),
  mine: z.boolean(),
  purged: z.boolean(),
  notice: z.object({ code: z.literal('CONTACT_SHARING_NOT_ALLOWED'), message: z.string() }).optional(),
});
export type ChatMessageView = z.infer<typeof chatMessageSchema>;

export const chatMessageListSchema = z.object({
  items: z.array(chatMessageSchema),
  nextCursor: z.string().nullable(),
  open: z.boolean(),
  closesAt: z.string().nullable(),
});

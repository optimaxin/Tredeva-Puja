import type { ChatSenderRole } from '../../db/schema/realtime.js';

export const CHAT_REPOSITORY = Symbol('CHAT_REPOSITORY');

export interface ChatMessageRecord {
  id: string;
  bookingId: string;
  senderId: string;
  senderRole: ChatSenderRole;
  /** AES-GCM envelope of the original text; null once purged. */
  bodyEnc: string | null;
  /** The recipient's view, ONLY for a flagged message (no plaintext at rest otherwise); null once purged. */
  maskedBody: string | null;
  flagged: boolean;
  clientId: string | null;
  createdAt: Date;
  purgedAt: Date | null;
}

export type NewChatMessage = Omit<ChatMessageRecord, 'id' | 'purgedAt'>;

export interface ChatCursor {
  ts: Date;
  id: string;
}

export interface ChatRepository {
  /** Inserts the message, or returns the sender's earlier one with the same `clientId` (`created: false`). */
  insert(message: NewChatMessage): Promise<{ message: ChatMessageRecord; created: boolean }>;
  findById(id: string): Promise<ChatMessageRecord | null>;
  /** Newest first, strictly older than `before` when given; up to `limit` rows. */
  listNewestFirst(bookingId: string, before: ChatCursor | undefined, limit: number): Promise<ChatMessageRecord[]>;
  /** Bookings that still have unpurged messages (the purge sweep's work list). */
  liveBookingIds(limit: number): Promise<string[]>;
  /** Nulls bodies and stamps `purged_at` on every unpurged message of the booking; returns how many. */
  purgeBooking(bookingId: string, at: Date): Promise<number>;
}

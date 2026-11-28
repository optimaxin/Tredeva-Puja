import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { chatMessages } from '../../../db/schema/realtime.js';
import type {
  ChatCursor,
  ChatMessageRecord,
  ChatRepository,
  NewChatMessage,
} from '../chat.repository.js';

@Injectable()
export class DrizzleChatRepository implements ChatRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async insert(m: NewChatMessage): Promise<{ message: ChatMessageRecord; created: boolean }> {
    const [row] = await this.db.insert(chatMessages).values(m).onConflictDoNothing().returning();
    if (row) return { message: row, created: true };
    // Only the (booking, sender, client_id) unique index can have refused it: return the earlier message.
    const [existing] = await this.db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.bookingId, m.bookingId),
          eq(chatMessages.senderId, m.senderId),
          eq(chatMessages.clientId, m.clientId ?? ''),
        ),
      );
    if (!existing) throw new Error('chat insert conflicted without a duplicate');
    return { message: existing, created: false };
  }

  async findById(id: string): Promise<ChatMessageRecord | null> {
    const [row] = await this.db.select().from(chatMessages).where(eq(chatMessages.id, id));
    return row ?? null;
  }

  listNewestFirst(bookingId: string, before: ChatCursor | undefined, limit: number) {
    const older = before
      ? or(
          lt(chatMessages.createdAt, before.ts),
          and(eq(chatMessages.createdAt, before.ts), lt(chatMessages.id, before.id)),
        )
      : undefined;
    return this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.bookingId, bookingId), older))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(limit);
  }

  async liveBookingIds(limit: number): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ id: chatMessages.bookingId })
      .from(chatMessages)
      .where(isNull(chatMessages.purgedAt))
      .limit(limit);
    return rows.map((r) => r.id);
  }

  async purgeBooking(bookingId: string, at: Date): Promise<number> {
    const rows = await this.db
      .update(chatMessages)
      .set({ bodyEnc: null, maskedBody: null, purgedAt: at })
      .where(and(eq(chatMessages.bookingId, bookingId), isNull(chatMessages.purgedAt)))
      .returning({ id: chatMessages.id });
    return rows.length;
  }
}

import { randomUUID } from 'node:crypto';
import type {
  ChatCursor,
  ChatMessageRecord,
  ChatRepository,
  NewChatMessage,
} from '../chat.repository.js';

export class InMemoryChatRepository implements ChatRepository {
  readonly rows: ChatMessageRecord[] = [];

  insert(m: NewChatMessage): Promise<{ message: ChatMessageRecord; created: boolean }> {
    const dup =
      m.clientId !== null &&
      this.rows.find((r) => r.bookingId === m.bookingId && r.senderId === m.senderId && r.clientId === m.clientId);
    if (dup) return Promise.resolve({ message: dup, created: false });
    const row: ChatMessageRecord = { ...m, id: randomUUID(), purgedAt: null };
    this.rows.push(row);
    return Promise.resolve({ message: row, created: true });
  }

  findById(id: string): Promise<ChatMessageRecord | null> {
    return Promise.resolve(this.rows.find((r) => r.id === id) ?? null);
  }

  listNewestFirst(bookingId: string, before: ChatCursor | undefined, limit: number) {
    const rows = this.rows
      .filter((r) => r.bookingId === bookingId)
      .filter(
        (r) =>
          !before ||
          r.createdAt < before.ts ||
          (r.createdAt.getTime() === before.ts.getTime() && r.id < before.id),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
    return Promise.resolve(rows.slice(0, limit));
  }

  liveBookingIds(limit: number): Promise<string[]> {
    return Promise.resolve([...new Set(this.rows.filter((r) => r.purgedAt === null).map((r) => r.bookingId))].slice(0, limit));
  }

  purgeBooking(bookingId: string, at: Date): Promise<number> {
    let n = 0;
    for (const r of this.rows) {
      if (r.bookingId === bookingId && r.purgedAt === null) {
        Object.assign(r, { bodyEnc: null, maskedBody: null, purgedAt: at });
        n++;
      }
    }
    return Promise.resolve(n);
  }
}

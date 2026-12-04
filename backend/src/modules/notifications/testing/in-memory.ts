import { randomUUID } from 'node:crypto';
import type { PushPlatform } from '../../../db/schema/dispatch.js';
import type { Permission } from '../../../db/schema/permissions.js';
import type { InMemoryIdentityStore } from '../../users/testing/in-memory.js';
import type {
  DeliveryRecord,
  NewDelivery,
  NewNotification,
  NotificationListRow,
  NotificationRecord,
  NotificationsRepository,
  PushTokenRecord,
} from '../repositories/notifications.repository.js';

/** In-memory NotificationsRepository with the same semantics as the Drizzle one (tests only). */
export class InMemoryNotificationsRepository implements NotificationsRepository {
  notifications: NotificationRecord[] = [];
  deliveries: DeliveryRecord[] = [];
  tokens: PushTokenRecord[] = [];

  /** The identity store is only needed for `listStaffUserIds`. */
  constructor(private readonly identity?: InMemoryIdentityStore) {}

  async insertNotification(input: NewNotification, deliveries: NewDelivery[], now: Date) {
    if (input.dedupeKey) {
      const existing = this.notifications.find(
        (n) => n.userId === input.userId && n.dedupeKey === input.dedupeKey,
      );
      if (existing) return { notification: structuredClone(existing), created: false };
    }
    const row: NotificationRecord = {
      id: randomUUID(),
      ...structuredClone(input),
      readAt: null,
      createdAt: now,
    };
    this.notifications.push(row);
    for (const d of deliveries) {
      this.deliveries.push({
        id: randomUUID(),
        notificationId: row.id,
        channel: d.channel,
        status: d.status,
        error: null,
        attemptedAt: now,
        providerMessageId: null,
        providerStatus: null,
        providerStatusAt: null,
      });
    }
    return { notification: structuredClone(row), created: true };
  }

  async findNotification(id: string) {
    const n = this.notifications.find((x) => x.id === id);
    return n ? structuredClone(n) : null;
  }

  async listDeliveries(notificationId: string) {
    return this.deliveries.filter((d) => d.notificationId === notificationId).map((d) => ({ ...d }));
  }

  async addDelivery(
    notificationId: string,
    delivery: NewDelivery & { error?: string | null },
    now: Date,
  ) {
    const row: DeliveryRecord = {
      id: randomUUID(),
      notificationId,
      channel: delivery.channel,
      status: delivery.status,
      error: delivery.error ?? null,
      attemptedAt: now,
      providerMessageId: null,
      providerStatus: null,
      providerStatusAt: null,
    };
    this.deliveries.push(row);
    return { ...row };
  }

  async settleDelivery(
    id: string,
    status: 'sent' | 'failed' | 'skipped',
    error: string | null,
    now: Date,
    providerMessageId?: string | null,
  ) {
    const d = this.deliveries.find((x) => x.id === id);
    if (!d || d.status !== 'queued') return null;
    Object.assign(d, { status, error, attemptedAt: now });
    if (providerMessageId) Object.assign(d, { providerMessageId, providerStatus: 'sent', providerStatusAt: now });
    return { ...d };
  }

  async noteDeliveryError(id: string, error: string) {
    const d = this.deliveries.find((x) => x.id === id);
    if (d?.status === 'queued') d.error = error.slice(0, 300);
  }

  async listForUser(
    userId: string,
    query: { after?: { ts: string; id: string }; limit: number },
  ): Promise<NotificationListRow[]> {
    const sorted = this.notifications
      .filter((n) => n.userId === userId)
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      );
    const rows = query.after
      ? sorted.filter((n) => {
          const t = n.createdAt.toISOString();
          return t < query.after!.ts || (t === query.after!.ts && n.id < query.after!.id);
        })
      : sorted;
    return rows
      .slice(0, query.limit)
      .map((n) => ({ record: structuredClone(n), cursorTs: n.createdAt.toISOString() }));
  }

  async countUnread(userId: string) {
    return this.notifications.filter((n) => n.userId === userId && !n.readAt).length;
  }

  async markRead(userId: string, id: string, now: Date) {
    const n = this.notifications.find((x) => x.id === id && x.userId === userId);
    if (!n) return false;
    n.readAt ??= now;
    return true;
  }

  async markAllRead(userId: string, now: Date) {
    const mine = this.notifications.filter((n) => n.userId === userId && !n.readAt);
    for (const n of mine) n.readAt = now;
    return mine.length;
  }

  async upsertPushToken(
    userId: string,
    token: string,
    userAgent: string | null,
    now: Date,
    maxPerUser: number,
    platform: PushPlatform = 'web',
  ) {
    const existing = this.tokens.find((t) => t.token === token);
    if (existing) Object.assign(existing, { userId, platform, userAgent, lastSeenAt: now });
    else {
      this.tokens.push({
        id: randomUUID(),
        userId,
        token,
        platform,
        userAgent,
        createdAt: now,
        lastSeenAt: now,
      });
    }
    const mine = this.tokens
      .filter((t) => t.userId === userId)
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
    const drop = new Set(mine.slice(maxPerUser).map((t) => t.id));
    this.tokens = this.tokens.filter((t) => !drop.has(t.id));
  }

  async deletePushToken(userId: string, token: string) {
    this.tokens = this.tokens.filter((t) => !(t.userId === userId && t.token === token));
  }

  async listPushTokens(userId: string) {
    return this.tokens.filter((t) => t.userId === userId).map((t) => ({ ...t }));
  }

  async deletePushTokens(tokens: string[]) {
    this.tokens = this.tokens.filter((t) => !tokens.includes(t.token));
  }

  async listStaffUserIds(permission: Permission) {
    const store = this.identity;
    if (!store) return [];
    const ids = new Set<string>();
    for (const r of store.roles) {
      if (r.role === 'admin' || r.role === 'super_admin') ids.add(r.userId);
      if (
        r.role === 'staff' &&
        store.permissions.some((p) => p.userId === r.userId && p.permission === permission)
      ) {
        ids.add(r.userId);
      }
    }
    return [...ids];
  }
}

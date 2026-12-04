import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import {
  notificationDeliveries,
  notifications,
  pushTokens,
  type NotificationDeliveryRow,
  type NotificationRow,
  type PushPlatform,
  type PushTokenRow,
} from '../../../db/schema/dispatch.js';
import type { Permission } from '../../../db/schema/permissions.js';
import { staffPermissions } from '../../../db/schema/staff.js';
import { userRoles } from '../../../db/schema/users.js';
import {
  type DeliveryRecord,
  type NewDelivery,
  type NewNotification,
  type NotificationListRow,
  type NotificationRecord,
  type NotificationsRepository,
  type PushTokenRecord,
} from '../repositories/notifications.repository.js';

const toNotification = (r: NotificationRow): NotificationRecord => ({ ...r });
const toDelivery = (r: NotificationDeliveryRow): DeliveryRecord => ({ ...r });
const toToken = (r: PushTokenRow): PushTokenRecord => ({ ...r });

const CURSOR_TS = sql<string>`to_char(${notifications.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

@Injectable()
export class DrizzleNotificationsRepository implements NotificationsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async insertNotification(
    input: NewNotification,
    deliveries: NewDelivery[],
    now: Date,
  ): Promise<{ notification: NotificationRecord; created: boolean }> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(notifications)
        .values({ ...input, createdAt: now })
        .onConflictDoNothing()
        .returning();
      if (!row) {
        const [existing] = await tx
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.userId, input.userId),
              eq(notifications.dedupeKey, input.dedupeKey ?? ''),
            ),
          );
        if (!existing) throw new Error('notification insert conflicted but no row was found');
        return { notification: toNotification(existing), created: false };
      }
      if (deliveries.length > 0) {
        await tx
          .insert(notificationDeliveries)
          .values(deliveries.map((d) => ({ ...d, notificationId: row.id, attemptedAt: now })));
      }
      return { notification: toNotification(row), created: true };
    });
  }

  async findNotification(id: string): Promise<NotificationRecord | null> {
    const [row] = await this.db.select().from(notifications).where(eq(notifications.id, id));
    return row ? toNotification(row) : null;
  }

  async listDeliveries(notificationId: string): Promise<DeliveryRecord[]> {
    const rows = await this.db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, notificationId))
      .orderBy(asc(notificationDeliveries.attemptedAt), asc(notificationDeliveries.id));
    return rows.map(toDelivery);
  }

  async addDelivery(
    notificationId: string,
    delivery: NewDelivery & { error?: string | null },
    now: Date,
  ): Promise<DeliveryRecord> {
    const [row] = await this.db
      .insert(notificationDeliveries)
      .values({
        notificationId,
        channel: delivery.channel,
        status: delivery.status,
        error: delivery.error ?? null,
        attemptedAt: now,
      })
      .returning();
    if (!row) throw new Error('delivery insert returned no row');
    return toDelivery(row);
  }

  async settleDelivery(
    id: string,
    status: 'sent' | 'failed' | 'skipped',
    error: string | null,
    now: Date,
    providerMessageId?: string | null,
  ): Promise<DeliveryRecord | null> {
    const [row] = await this.db
      .update(notificationDeliveries)
      .set({
        status,
        error,
        attemptedAt: now,
        ...(providerMessageId ? { providerMessageId, providerStatus: 'sent' as const, providerStatusAt: now } : {}),
      })
      .where(and(eq(notificationDeliveries.id, id), eq(notificationDeliveries.status, 'queued')))
      .returning();
    return row ? toDelivery(row) : null;
  }

  async noteDeliveryError(id: string, error: string): Promise<void> {
    await this.db
      .update(notificationDeliveries)
      .set({ error: error.slice(0, 300) })
      .where(and(eq(notificationDeliveries.id, id), eq(notificationDeliveries.status, 'queued')));
  }

  async listForUser(
    userId: string,
    query: { after?: { ts: string; id: string }; limit: number },
  ): Promise<NotificationListRow[]> {
    const after = query.after;
    const rows = await this.db
      .select({ row: notifications, cursorTs: CURSOR_TS })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          after
            ? or(
                lt(notifications.createdAt, sql`${after.ts}::timestamptz`),
                and(
                  eq(notifications.createdAt, sql`${after.ts}::timestamptz`),
                  lt(notifications.id, after.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(query.limit);
    return rows.map((r) => ({ record: toNotification(r.row), cursorTs: r.cursorTs }));
  }

  async countUnread(userId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return r?.n ?? 0;
  }

  async markRead(userId: string, id: string, now: Date): Promise<boolean> {
    const [owned] = await this.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
    if (!owned) return false;
    await this.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(eq(notifications.id, id), isNull(notifications.readAt)));
    return true;
  }

  async markAllRead(userId: string, now: Date): Promise<number> {
    const rows = await this.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
      .returning({ id: notifications.id });
    return rows.length;
  }

  async upsertPushToken(
    userId: string,
    token: string,
    userAgent: string | null,
    now: Date,
    maxPerUser: number,
    platform: PushPlatform = 'web',
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      // A token belongs to the device's current user: signing in as someone else on the same browser moves it.
      await tx
        .insert(pushTokens)
        .values({ userId, token, platform, userAgent, createdAt: now, lastSeenAt: now })
        .onConflictDoUpdate({
          target: pushTokens.token,
          set: { userId, platform, userAgent, lastSeenAt: now },
        });
      const mine = await tx
        .select({ id: pushTokens.id })
        .from(pushTokens)
        .where(eq(pushTokens.userId, userId))
        .orderBy(desc(pushTokens.lastSeenAt), desc(pushTokens.id));
      const surplus = mine.slice(maxPerUser).map((r) => r.id);
      if (surplus.length > 0) await tx.delete(pushTokens).where(inArray(pushTokens.id, surplus));
    });
  }

  async deletePushToken(userId: string, token: string): Promise<void> {
    await this.db
      .delete(pushTokens)
      .where(and(eq(pushTokens.userId, userId), eq(pushTokens.token, token)));
  }

  async listPushTokens(userId: string): Promise<PushTokenRecord[]> {
    const rows = await this.db.select().from(pushTokens).where(eq(pushTokens.userId, userId));
    return rows.map(toToken);
  }

  async deletePushTokens(tokens: string[]): Promise<void> {
    if (tokens.length === 0) return;
    await this.db.delete(pushTokens).where(inArray(pushTokens.token, tokens));
  }

  async listStaffUserIds(permission: Permission): Promise<string[]> {
    const rows = (await this.db.execute(
      sql`select distinct r.user_id as id from ${userRoles} r
           where r.role in ('admin', 'super_admin')
              or (r.role = 'staff' and exists (
                    select 1 from ${staffPermissions} p
                     where p.user_id = r.user_id and p.permission = ${permission}))`,
    )) as unknown as { id: string }[];
    return rows.map((r) => r.id);
  }
}

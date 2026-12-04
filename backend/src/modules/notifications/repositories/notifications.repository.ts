import type {
  DeliveryStatus,
  NotificationChannel,
  NotificationPriority,
  ProviderStatus,
  PushPlatform,
} from '../../../db/schema/dispatch.js';
import type { Permission } from '../../../db/schema/permissions.js';

export const NOTIFICATIONS_REPOSITORY = Symbol('NOTIFICATIONS_REPOSITORY');

export interface NotificationRecord {
  id: string;
  userId: string;
  template: string;
  data: Record<string, unknown>;
  priority: NotificationPriority;
  dedupeKey: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface DeliveryRecord {
  id: string;
  notificationId: string;
  channel: NotificationChannel;
  status: DeliveryStatus;
  error: string | null;
  attemptedAt: Date;
  /** Phase 12b: the WhatsApp message id, and the provider's latest delivery status for it (webhook). */
  providerMessageId: string | null;
  providerStatus: ProviderStatus | null;
  providerStatusAt: Date | null;
}

export interface PushTokenRecord {
  id: string;
  userId: string;
  token: string;
  platform: PushPlatform;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface NewNotification {
  userId: string;
  template: string;
  data: Record<string, unknown>;
  priority: NotificationPriority;
  dedupeKey: string | null;
}

export interface NewDelivery {
  channel: NotificationChannel;
  status: DeliveryStatus;
}

export interface NotificationListRow {
  record: NotificationRecord;
  cursorTs: string;
}

export interface NotificationsRepository {
  /**
   * Inserts the notification and its first delivery rows in ONE transaction. A second insert with the same
   * (userId, dedupeKey) returns the existing row (`created: false`) and writes nothing.
   */
  insertNotification(
    input: NewNotification,
    deliveries: NewDelivery[],
    now: Date,
  ): Promise<{ notification: NotificationRecord; created: boolean }>;
  findNotification(id: string): Promise<NotificationRecord | null>;
  listDeliveries(notificationId: string): Promise<DeliveryRecord[]>;
  addDelivery(
    notificationId: string,
    delivery: NewDelivery & { error?: string | null },
    now: Date,
  ): Promise<DeliveryRecord>;
  /** Compare-and-set: only a `queued` row changes (so a repeated job never sends twice). Null when it was not queued. */
  settleDelivery(
    id: string,
    status: Exclude<DeliveryStatus, 'queued'>,
    error: string | null,
    now: Date,
    /** WhatsApp only: the Cloud API message id, so a later webhook status finds this row. */
    providerMessageId?: string | null,
  ): Promise<DeliveryRecord | null>;
  /** Records the last error on a still-queued row (an email retry). */
  noteDeliveryError(id: string, error: string): Promise<void>;

  /** Newest first. */
  listForUser(
    userId: string,
    query: { after?: { ts: string; id: string }; limit: number },
  ): Promise<NotificationListRow[]>;
  countUnread(userId: string): Promise<number>;
  /** False when the notification does not exist or is not the user's. Idempotent. */
  markRead(userId: string, id: string, now: Date): Promise<boolean>;
  markAllRead(userId: string, now: Date): Promise<number>;

  upsertPushToken(
    userId: string,
    token: string,
    userAgent: string | null,
    now: Date,
    maxPerUser: number,
    platform?: PushPlatform,
  ): Promise<void>;
  /** Removes the token only when it belongs to the user. */
  deletePushToken(userId: string, token: string): Promise<void>;
  listPushTokens(userId: string): Promise<PushTokenRecord[]>;
  /** Drops tokens FCM reported as dead. */
  deletePushTokens(tokens: string[]): Promise<void>;

  /** admin / super_admin users plus staff holding `permission`. */
  listStaffUserIds(permission: Permission): Promise<string[]>;
}

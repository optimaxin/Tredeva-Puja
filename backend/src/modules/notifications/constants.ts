import type { NotificationChannel, NotificationPriority } from '../../db/schema/dispatch.js';

/** Queue job that delivers one notification's push / email channels (job id `notify-<notificationId>`). */
export const NOTIFY_DELIVER_JOB = 'notify.deliver';
export const NOTIFICATIONS_DEFAULT_LIMIT = 20;
export const NOTIFICATIONS_MAX_LIMIT = 50;
/** The most devices one user can have registered; the oldest tokens are dropped beyond this. */
export const MAX_PUSH_TOKENS_PER_USER = 10;
/** Tries of `notify.deliver` (an email provider outage retries; push never does, it falls back to email). */
export const NOTIFY_DELIVER_ATTEMPTS = 4;
export const NOTIFY_DELIVER_BACKOFF_MS = 30_000;

/** The first channel(s) a priority sends to. Urgent falls back to email in the delivery job. */
export const FIRST_CHANNELS: Record<NotificationPriority, NotificationChannel[]> = {
  urgent: ['push'],
  normal: ['email'],
  low: [],
};

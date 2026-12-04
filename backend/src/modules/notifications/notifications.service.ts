import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { Locale } from '../../db/schema/enums.js';
import type { NotificationChannel, NotificationPriority } from '../../db/schema/dispatch.js';
import type { Permission } from '../../db/schema/permissions.js';
import { JOB_QUEUE, type JobQueue } from '../../queue/job-queue.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import {
  FIRST_CHANNELS,
  NOTIFY_DELIVER_ATTEMPTS,
  NOTIFY_DELIVER_BACKOFF_MS,
  NOTIFY_DELIVER_JOB,
} from './constants.js';
import {
  REALTIME_PUBLISHER,
  type RealtimePublisher,
} from './realtime-publisher.js';
import {
  NOTIFICATIONS_REPOSITORY,
  type NotificationRecord,
  type NotificationsRepository,
} from './repositories/notifications.repository.js';
import { WhatsappChannel } from './whatsapp/whatsapp-channel.service.js';
import { TEMPLATES, renderStored, type TemplateData, type TemplateName } from './templates.js';

export interface NotifyOptions {
  /** Overrides the template's default priority (and with it the channel routing). */
  priority?: NotificationPriority;
  /** Re-running the same code path (a retried job) must not notify twice. */
  dedupeKey?: string;
}

/** The API shape of a notification, rendered in the user's locale. */
export interface NotificationView {
  id: string;
  template: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  priority: NotificationPriority;
  readAt: string | null;
  createdAt: string;
}

export const toNotificationView = (n: NotificationRecord, locale: Locale): NotificationView => {
  const { title, body } = renderStored(n.template, n.data, locale);
  return {
    id: n.id,
    template: n.template,
    title,
    body,
    data: n.data,
    priority: n.priority,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
};


/**
 * THE way to message a user (docs/PHASE6_CONTRACT.md, decision 8): an in-app row always, then push / email by priority
 * through a queued `notify.deliver` job (never inline in a request). `notify` never throws for delivery problems: the
 * in-app row exists once the insert committed, and a failed enqueue is logged and reported.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  private readonly clock: Clock;

  constructor(
    @Inject(NOTIFICATIONS_REPOSITORY) private readonly repo: NotificationsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(REALTIME_PUBLISHER) private readonly realtime: RealtimePublisher,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
    /** Phase 12b. A user who opted in gets a mapped template on WhatsApp first, then the usual channel as fallback. */
    @Optional() private readonly whatsapp?: WhatsappChannel,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Returns the notification id, or null when the user does not exist. */
  async notify<N extends TemplateName>(
    userId: string,
    template: N,
    data: TemplateData<N>,
    opts: NotifyOptions = {},
  ): Promise<string | null> {
    const user = await this.users.findById(userId);
    if (!user) return null;
    const priority = opts.priority ?? TEMPLATES[template].priority;
    const now = this.clock();
    const viaWhatsApp = (await this.whatsapp?.eligible(user, template, data)) ?? false;
    const firstChannels: NotificationChannel[] = viaWhatsApp ? ['whatsapp'] : FIRST_CHANNELS[priority];
    const { notification, created } = await this.repo.insertNotification(
      {
        userId,
        template,
        data: data as unknown as Record<string, unknown>,
        priority,
        dedupeKey: opts.dedupeKey ?? null,
      },
      [
        { channel: 'inapp', status: 'sent' },
        ...firstChannels.map((channel) => ({ channel, status: 'queued' as const })),
      ],
      now,
    );
    if (created) {
      await this.realtime.emitToUser(userId, 'notification.new', toNotificationView(notification, user.locale));
    }
    await this.enqueueDelivery(notification.id, firstChannels.length > 0);
    return notification.id;
  }

  /** Every admin and every staff member holding `permission` (de-duplicated, one notification each). */
  async notifyStaff<N extends TemplateName>(
    permission: Permission,
    template: N,
    data: TemplateData<N>,
    opts: NotifyOptions & { dedupeScope?: string } = {},
  ): Promise<number> {
    const ids = await this.repo.listStaffUserIds(permission);
    let sent = 0;
    for (const id of ids) {
      const dedupeKey = opts.dedupeKey ?? (opts.dedupeScope ? `${opts.dedupeScope}` : undefined);
      if ((await this.notify(id, template, data, { ...opts, dedupeKey })) !== null) sent++;
    }
    return sent;
  }

  private async enqueueDelivery(notificationId: string, hasQueuedChannel: boolean): Promise<void> {
    if (!hasQueuedChannel) return;
    try {
      await this.queue.add(
        NOTIFY_DELIVER_JOB,
        { notificationId },
        {
          jobId: `notify-${notificationId}`,
          attempts: NOTIFY_DELIVER_ATTEMPTS,
          backoff: { type: 'exponential', delayMs: NOTIFY_DELIVER_BACKOFF_MS },
        },
      );
    } catch (err) {
      this.logger.warn(`could not queue delivery: ${err instanceof Error ? err.message : String(err)}`);
      Sentry.captureException(err, { tags: { area: 'notify.enqueue' } });
    }
  }
}

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { NotificationChannel } from '../../db/schema/dispatch.js';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { MetricsService } from '../../metrics/metrics.service.js';
import type { JobContext } from '../../queue/job-queue.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { EMAIL_SENDER, type EmailSender } from '../bookings/email/email-sender.js';
import type { UserRecord } from '../users/repositories/records.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { FIRST_CHANNELS } from './constants.js';
import { PUSH_SENDER, type PushSender } from './push/push-sender.js';
import {
  NOTIFICATIONS_REPOSITORY,
  type DeliveryRecord,
  type NotificationRecord,
  type NotificationsRepository,
} from './repositories/notifications.repository.js';
import { renderStored } from './templates.js';
import { WhatsappChannel } from './whatsapp/whatsapp-channel.service.js';

/** What a delivery attempt ended as; `retry` keeps the row queued for the job's next try. */
type Outcome = { kind: 'sent'; providerMessageId?: string } | { kind: 'skipped' | 'failed'; reason: string } | { kind: 'retry'; reason: string };

/**
 * The `notify.deliver` job. Per queued delivery row: push (to every registered token; dead tokens are deleted) or
 * email. An `urgent` push that is skipped (no token, no credentials) or fails falls back to email at once. An email
 * provider outage keeps the row queued so the job retries; the last try marks it failed. Rows already settled are never
 * touched, so a repeated job (the queue delivers at least once) never sends twice.
 */
@Injectable()
export class NotificationDeliveryService {
  private readonly logger = new Logger('NotifyDeliver');
  private readonly clock: Clock;

  constructor(
    @Inject(NOTIFICATIONS_REPOSITORY) private readonly repo: NotificationsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
    /** Phase 12b. Absent (or switched off) = no WhatsApp rows are ever queued, so nothing here runs. */
    @Optional() private readonly whatsapp?: WhatsappChannel,
  ) {
    this.clock = clock ?? systemClock;
  }

  async deliver(notificationId: string, ctx?: JobContext): Promise<void> {
    const n = await this.repo.findNotification(notificationId);
    if (!n) return;
    const queued = (await this.repo.listDeliveries(notificationId)).filter(
      (d) => d.status === 'queued',
    );
    let retryReason: string | null = null;
    for (const d of queued) {
      const outcome = await this.run(n, d);
      const reason = await this.settle(n, d, outcome, ctx?.isFinalAttempt ?? false);
      retryReason ??= reason;
    }
    if (retryReason) throw new Error(retryReason);
  }

  private async run(n: NotificationRecord, d: DeliveryRecord): Promise<Outcome> {
    const user = await this.users.findById(n.userId);
    if (!user) return { kind: 'skipped', reason: 'no_user' };
    const msg = renderStored(n.template, n.data, user.locale);
    if (d.channel === 'whatsapp') return this.sendWhatsapp(n, user);
    if (d.channel === 'push') return this.sendPush(n, msg);
    if (d.channel === 'email') return this.sendEmail(user.emailEnc, user.displayName, msg);
    return { kind: 'skipped', reason: 'inapp_is_the_row' };
  }

  private async sendWhatsapp(n: NotificationRecord, user: UserRecord): Promise<Outcome> {
    if (!this.whatsapp) return { kind: 'skipped', reason: 'whatsapp_not_configured' };
    const out = await this.whatsapp.send(user, n.template, n.data);
    return out.kind === 'sent' ? { kind: 'sent', providerMessageId: out.messageId } : out;
  }

  private async sendPush(n: NotificationRecord, msg: { title: string; body: string }): Promise<Outcome> {
    if (!this.push.configured) return { kind: 'skipped', reason: 'push_not_configured' };
    const tokens = (await this.repo.listPushTokens(n.userId)).map((t) => t.token);
    if (tokens.length === 0) return { kind: 'skipped', reason: 'no_token' };
    const data: Record<string, string> = { template: n.template, notificationId: n.id };
    const bookingId = n.data['bookingId'];
    if (typeof bookingId === 'string') data['bookingId'] = bookingId;
    const res = await this.push.send(tokens, { ...msg, data });
    if (res.invalidTokens.length > 0) await this.repo.deletePushTokens(res.invalidTokens);
    if (res.sent > 0) return { kind: 'sent' };
    return { kind: 'failed', reason: res.error ?? 'no_token_accepted' };
  }

  private async sendEmail(
    emailEnc: string | null,
    name: string | null,
    msg: { title: string; body: string },
  ): Promise<Outcome> {
    const address = this.crypto.decryptNullable(PII_FIELDS.userEmail, emailEnc);
    if (!address) return { kind: 'skipped', reason: 'no_email' };
    try {
      await this.email.send({
        to: { address, name: name ?? undefined },
        subject: msg.title,
        text: msg.body,
      });
      this.metrics.emailsSent.inc({ topic: 'notification' });
      return { kind: 'sent' };
    } catch (err) {
      // The provider error carries the status only (never the address).
      return { kind: 'retry', reason: err instanceof Error ? err.message : 'email_failed' };
    }
  }

  /** Writes the outcome; returns a reason when the job must retry. */
  private async settle(
    n: NotificationRecord,
    d: DeliveryRecord,
    outcome: Outcome,
    finalAttempt: boolean,
  ): Promise<string | null> {
    const now = this.clock();
    if (outcome.kind === 'retry') {
      if (!finalAttempt) {
        await this.repo.noteDeliveryError(d.id, outcome.reason);
        return outcome.reason;
      }
      const failed = await this.repo.settleDelivery(d.id, 'failed', outcome.reason.slice(0, 300), now);
      // Out of retries on WhatsApp: the user still gets the message on their usual channel.
      return failed ? this.fallback(n, d, finalAttempt) : null;
    }
    const error = outcome.kind === 'sent' ? null : outcome.reason.slice(0, 300);
    const settled = await this.repo.settleDelivery(
      d.id,
      outcome.kind,
      error,
      now,
      outcome.kind === 'sent' ? outcome.providerMessageId : undefined,
    );
    if (!settled) return null; // someone else finished it
    if (outcome.kind !== 'sent') {
      this.logger.log(`${d.channel} ${outcome.kind} (${outcome.reason})`);
      return this.fallback(n, d, finalAttempt);
    }
    return null;
  }

  /**
   * A WhatsApp delivery that did not go out falls back to the priority's usual first channel (push for urgent, email
   * otherwise); an urgent push that did not go out falls back to email. Each fallback is its own queued row, run now.
   */
  private async fallback(n: NotificationRecord, d: DeliveryRecord, finalAttempt: boolean): Promise<string | null> {
    const channels: NotificationChannel[] =
      d.channel === 'whatsapp'
        ? FIRST_CHANNELS[n.priority]
        : d.channel === 'push' && n.priority === 'urgent'
          ? ['email']
          : [];
    for (const channel of channels) {
      const row = await this.repo.addDelivery(n.id, { channel, status: 'queued' }, this.clock());
      const r = await this.settle(n, row, await this.run(n, row), finalAttempt);
      if (r) return r;
    }
    return null;
  }
}

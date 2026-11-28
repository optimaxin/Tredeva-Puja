import { Inject, Injectable, Logger } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service.js';

/**
 * The slice of the notifications service (6a) that 6b needs, one method per pre-registered template (`chat_message`,
 * `call_incoming`, `trust_flag_high`). No body, OTP, phone number or coordinate ever goes into the data (push and email
 * travel through third parties). Callers catch: a failing notification must not fail a chat send or a token issuance.
 */
export const NOTIFIER = Symbol('NOTIFIER');

export interface BookingRef {
  bookingId: string;
  code: string;
}

export interface Notifier {
  chatMessage(userId: string, data: BookingRef & { fromRole: 'customer' | 'pandit' }): Promise<void>;
  callIncoming(userId: string, data: BookingRef & { fromRole: 'customer' | 'pandit' }): Promise<void>;
  /** Every admin and every staff member holding `trust.review`. */
  trustFlagHigh(data: BookingRef & { flagId: string | null }): Promise<void>;
}

/** The real adapter: forwards to NotificationsService (slice 6a). */
@Injectable()
export class NotificationsBridge implements Notifier {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  async chatMessage(userId: string, data: BookingRef & { fromRole: 'customer' | 'pandit' }): Promise<void> {
    await this.notifications.notify(userId, 'chat_message', data);
  }

  async callIncoming(userId: string, data: BookingRef & { fromRole: 'customer' | 'pandit' }): Promise<void> {
    await this.notifications.notify(userId, 'call_incoming', data);
  }

  async trustFlagHigh(data: BookingRef & { flagId: string | null }): Promise<void> {
    await this.notifications.notifyStaff('trust.review', 'trust_flag_high', data, {
      dedupeScope: `trust-high:${data.bookingId}`,
    });
  }
}

/** Fallback when no notifications service is wired: logs the template name only. */
export class LoggingNotifier implements Notifier {
  private readonly logger = new Logger('Notifier');
  chatMessage(): Promise<void> {
    this.logger.debug('chat_message (no notifications service wired)');
    return Promise.resolve();
  }
  callIncoming(): Promise<void> {
    this.logger.debug('call_incoming (no notifications service wired)');
    return Promise.resolve();
  }
  trustFlagHigh(): Promise<void> {
    this.logger.debug('trust_flag_high (no notifications service wired)');
    return Promise.resolve();
  }
}

/** Tests: records every call. */
export class RecordingNotifier implements Notifier {
  readonly chat: { userId: string; data: BookingRef & { fromRole: string } }[] = [];
  readonly calls: { userId: string; data: BookingRef & { fromRole: string } }[] = [];
  readonly trustHigh: (BookingRef & { flagId: string | null })[] = [];
  failWith: Error | null = null;

  private guard(): Promise<void> {
    return this.failWith ? Promise.reject(this.failWith) : Promise.resolve();
  }
  async chatMessage(userId: string, data: BookingRef & { fromRole: 'customer' | 'pandit' }): Promise<void> {
    await this.guard();
    this.chat.push({ userId, data });
  }
  async callIncoming(userId: string, data: BookingRef & { fromRole: 'customer' | 'pandit' }): Promise<void> {
    await this.guard();
    this.calls.push({ userId, data });
  }
  async trustFlagHigh(data: BookingRef & { flagId: string | null }): Promise<void> {
    await this.guard();
    this.trustHigh.push(data);
  }
}

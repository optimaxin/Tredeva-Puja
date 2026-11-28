import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { createEmailSender } from '../bookings/email/create-email-sender.js';
import { EMAIL_SENDER } from '../bookings/email/email-sender.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { MeNotificationsController } from './me-notifications.controller.js';
import { NotificationDeliveryService } from './notification-delivery.service.js';
import { NotificationsDataModule } from './notifications-data.module.js';
import { NotificationsHandlers } from './notifications.handlers.js';
import { NotificationsService } from './notifications.service.js';
import { FcmPushSender, PUSH_SENDER } from './push/push-sender.js';
import { RealtimePublisherModule } from './realtime-publisher.js';

/**
 * `NotificationsService.notify` (the only way to message a user), `/me/push-tokens` and `/me/notifications*`, and the
 * `notify.deliver` job. Also brings in the global REALTIME_PUBLISHER (a no-op until slice 6b's gateway registers).
 */
@Module({
  imports: [NotificationsDataModule, IdentityDataModule, AuthModule, RealtimePublisherModule],
  controllers: [MeNotificationsController],
  providers: [
    { provide: EMAIL_SENDER, inject: [ENV], useFactory: createEmailSender },
    { provide: PUSH_SENDER, useClass: FcmPushSender },
    NotificationsService,
    NotificationDeliveryService,
    NotificationsHandlers,
  ],
  exports: [NotificationsService, NotificationDeliveryService, NotificationsHandlers, NotificationsDataModule],
})
export class NotificationsModule {}

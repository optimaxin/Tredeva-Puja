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
import type { Env } from '../../config/env.schema.js';
import { ExpoPushSender, FcmPushSender, PUSH_SENDER, RoutingPushSender } from './push/push-sender.js';
import { RealtimePublisherModule } from './realtime-publisher.js';
import { MetaWhatsappSender } from './whatsapp/meta-whatsapp-sender.js';
import { MeWhatsappController } from './whatsapp/me-whatsapp.controller.js';
import { parseWhatsappTemplateMap } from './whatsapp/template-map.js';
import { WhatsappChannel, WHATSAPP_SETTINGS, type WhatsappSettings } from './whatsapp/whatsapp-channel.service.js';
import { WhatsappConsentService } from './whatsapp/whatsapp-consent.service.js';
import { DisabledWhatsappSender, WHATSAPP_SENDER } from './whatsapp/whatsapp.port.js';
import { WhatsappWebhookController } from './whatsapp/whatsapp-webhook.controller.js';
import { WhatsappWebhookService } from './whatsapp/whatsapp-webhook.service.js';

/**
 * `NotificationsService.notify` (the only way to message a user), `/me/push-tokens` and `/me/notifications*`, and the
 * `notify.deliver` job. Also brings in the global REALTIME_PUBLISHER (a no-op until slice 6b's gateway registers).
 */
@Module({
  imports: [NotificationsDataModule, IdentityDataModule, AuthModule, RealtimePublisherModule],
  controllers: [MeNotificationsController, MeWhatsappController, WhatsappWebhookController],
  providers: [
    { provide: EMAIL_SENDER, inject: [ENV], useFactory: createEmailSender },
    FcmPushSender,
    {
      provide: PUSH_SENDER,
      inject: [ENV, FcmPushSender],
      useFactory: (env: Env, fcm: FcmPushSender) =>
        new RoutingPushSender(
          fcm,
          new ExpoPushSender({ enabled: env.EXPO_PUSH_ENABLED, accessToken: env.EXPO_ACCESS_TOKEN }),
        ),
    },
    {
      provide: WHATSAPP_SETTINGS,
      inject: [ENV],
      useFactory: (env: Env): WhatsappSettings => ({
        enabled: env.WHATSAPP_ENABLED,
        templates: env.WHATSAPP_ENABLED ? parseWhatsappTemplateMap(env.WHATSAPP_TEMPLATES) : {},
        appSecret: env.WHATSAPP_APP_SECRET,
        verifyToken: env.WHATSAPP_VERIFY_TOKEN,
      }),
    },
    {
      provide: WHATSAPP_SENDER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.WHATSAPP_ENABLED && env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID
          ? new MetaWhatsappSender({
              accessToken: env.WHATSAPP_ACCESS_TOKEN,
              phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
              apiVersion: env.WHATSAPP_API_VERSION,
            })
          : new DisabledWhatsappSender(),
    },
    WhatsappChannel,
    WhatsappConsentService,
    WhatsappWebhookService,
    NotificationsService,
    NotificationDeliveryService,
    NotificationsHandlers,
  ],
  exports: [
    NotificationsService,
    NotificationDeliveryService,
    NotificationsHandlers,
    NotificationsDataModule,
    WhatsappChannel,
    WhatsappConsentService,
  ],
})
export class NotificationsModule {}

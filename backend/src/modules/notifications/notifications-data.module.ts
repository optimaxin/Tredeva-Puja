import { Module } from '@nestjs/common';
import { DrizzleNotificationsRepository } from './drizzle/drizzle-notifications.repository.js';
import { DrizzleWhatsappRepository } from './whatsapp/drizzle-whatsapp.repository.js';
import { WHATSAPP_REPOSITORY } from './whatsapp/whatsapp.repository.js';
import { NOTIFICATIONS_REPOSITORY } from './repositories/notifications.repository.js';

/** Persistence for notifications, bound to the interface. Tests override this token with the in-memory fake. */
@Module({
  providers: [
    { provide: NOTIFICATIONS_REPOSITORY, useClass: DrizzleNotificationsRepository },
    { provide: WHATSAPP_REPOSITORY, useClass: DrizzleWhatsappRepository },
  ],
  exports: [NOTIFICATIONS_REPOSITORY, WHATSAPP_REPOSITORY],
})
export class NotificationsDataModule {}

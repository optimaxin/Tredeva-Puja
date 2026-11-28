import { Module } from '@nestjs/common';
import { DrizzleNotificationsRepository } from './drizzle/drizzle-notifications.repository.js';
import { NOTIFICATIONS_REPOSITORY } from './repositories/notifications.repository.js';

/** Persistence for notifications, bound to the interface. Tests override this token with the in-memory fake. */
@Module({
  providers: [{ provide: NOTIFICATIONS_REPOSITORY, useClass: DrizzleNotificationsRepository }],
  exports: [NOTIFICATIONS_REPOSITORY],
})
export class NotificationsDataModule {}

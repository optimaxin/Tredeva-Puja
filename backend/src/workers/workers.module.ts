import { Module } from '@nestjs/common';
import { BookingsModule } from '../modules/bookings/bookings.module.js';
import { ChadawaHandlers } from '../modules/chadawa/chadawa.handlers.js';
import { ChadawaModule } from '../modules/chadawa/chadawa.module.js';
import { LibraryHandlers } from '../modules/library/library.handlers.js';
import { LibraryModule } from '../modules/library/library.module.js';
import { LiveVideoHandlers } from '../modules/live-video/live-video.handlers.js';
import { LiveVideoModule } from '../modules/live-video/live-video.module.js';
import { TemplePortalHandlers } from '../modules/temple-portal/temple-portal.handlers.js';
import { TemplePortalModule } from '../modules/temple-portal/temple-portal.module.js';
import { SubscriptionsHandlers } from '../modules/subscriptions/subscriptions.handlers.js';
import { SubscriptionsModule } from '../modules/subscriptions/subscriptions.module.js';
import { TemplePujaHandlers } from '../modules/temple-pujas/temple-pujas.handlers.js';
import { TemplePujasModule } from '../modules/temple-pujas/temple-pujas.module.js';
import { DispatchHandlers } from '../modules/dispatch/dispatch.handlers.js';
import { DispatchModule } from '../modules/dispatch/dispatch.module.js';
import { NotificationsHandlers } from '../modules/notifications/notifications.handlers.js';
import { NotificationsModule } from '../modules/notifications/notifications.module.js';
import { BookingExpiryHandlers } from './booking-expiry.handlers.js';
import { OpsHandlers } from './ops.handlers.js';
import { OutboxDrainer } from './outbox-drainer.js';
import { WORKER_REGISTRARS } from './worker-registrar.js';
import { WorkerRunner } from './worker-runner.js';

/** Background work (queue consumer, outbox drainer). Imported by AppModule; gated by WORKERS_ENABLED at runtime. */
@Module({
  imports: [
    BookingsModule,
    DispatchModule,
    NotificationsModule,
    ChadawaModule,
    TemplePujasModule,
    LiveVideoModule,
    SubscriptionsModule,
    LibraryModule,
    TemplePortalModule,
  ],
  providers: [
    BookingExpiryHandlers,
    OpsHandlers,
    OutboxDrainer,
    // Extra job handlers by slice: add yours to this list (slice 6b: chat purge, ...).
    {
      provide: WORKER_REGISTRARS,
      inject: [
        DispatchHandlers,
        NotificationsHandlers,
        ChadawaHandlers,
        TemplePujaHandlers,
        LiveVideoHandlers,
        SubscriptionsHandlers,
        LibraryHandlers,
        TemplePortalHandlers,
      ],
      useFactory: (...registrars: unknown[]) => registrars,
    },
    WorkerRunner,
  ],
  exports: [OutboxDrainer, BookingExpiryHandlers],
})
export class WorkersModule {}

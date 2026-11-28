import { Module } from '@nestjs/common';
import { BookingsModule } from '../modules/bookings/bookings.module.js';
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
  imports: [BookingsModule, DispatchModule, NotificationsModule],
  providers: [
    BookingExpiryHandlers,
    OpsHandlers,
    OutboxDrainer,
    // Extra job handlers by slice: add yours to this list (slice 6b: chat purge, ...).
    {
      provide: WORKER_REGISTRARS,
      inject: [DispatchHandlers, NotificationsHandlers],
      useFactory: (...registrars: unknown[]) => registrars,
    },
    WorkerRunner,
  ],
  exports: [OutboxDrainer, BookingExpiryHandlers],
})
export class WorkersModule {}

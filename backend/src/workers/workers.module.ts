import { Module } from '@nestjs/common';
import { BookingsModule } from '../modules/bookings/bookings.module.js';
import { BookingExpiryHandlers } from './booking-expiry.handlers.js';
import { OpsHandlers } from './ops.handlers.js';
import { OutboxDrainer } from './outbox-drainer.js';
import { WorkerRunner } from './worker-runner.js';

/** Background work (queue consumer, outbox drainer). Imported by AppModule; gated by WORKERS_ENABLED at runtime. */
@Module({
  imports: [BookingsModule],
  providers: [BookingExpiryHandlers, OpsHandlers, OutboxDrainer, WorkerRunner],
  exports: [OutboxDrainer, BookingExpiryHandlers],
})
export class WorkersModule {}

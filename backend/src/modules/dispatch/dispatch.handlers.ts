import { Injectable } from '@nestjs/common';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { DISPATCH_JOB } from './constants.js';
import { DispatchLifecycleService, type StatusChangeJob } from './dispatch-lifecycle.service.js';
import { DispatchService, type StartJob } from './dispatch.service.js';

interface BookingJob {
  bookingId: string;
}

/**
 * Queue handlers of slice 6a. The outbox topics `booking.confirmed` and `booking.cancelled` reach dispatch through the
 * fan-out jobs `dispatch.on-confirmed` / `dispatch.on-cancelled` (their own handlers stay with email / order expiry);
 * the three new topics are consumed here under their own names. All handlers are idempotent (at-least-once delivery).
 */
@Injectable()
export class DispatchHandlers implements WorkerRegistrar {
  constructor(
    private readonly dispatch: DispatchService,
    private readonly lifecycle: DispatchLifecycleService,
  ) {}

  register({ queue, counted }: WorkerRegistrationContext): void {
    queue.process<BookingJob>(
      DISPATCH_JOB.onConfirmed,
      counted(DISPATCH_JOB.onConfirmed, async (d) => void (await this.dispatch.onBookingConfirmed(d.bookingId))),
    );
    queue.process<StartJob>(
      DISPATCH_JOB.start,
      counted(DISPATCH_JOB.start, (d) => this.dispatch.onStartJob(d)),
    );
    queue.process<{ offerId: string }>(
      DISPATCH_JOB.offerTimeout,
      counted(DISPATCH_JOB.offerTimeout, (d) => this.dispatch.expireOffer(d.offerId)),
    );
    queue.process<BookingJob>(
      DISPATCH_JOB.onCancelled,
      counted(DISPATCH_JOB.onCancelled, (d) => this.lifecycle.onCancelled(d.bookingId)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.bookingPanditAssigned,
      counted(OUTBOX_TOPIC.bookingPanditAssigned, (d) => this.lifecycle.onAssigned(d.bookingId)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.bookingPanditUnassigned,
      counted(OUTBOX_TOPIC.bookingPanditUnassigned, (d) => this.lifecycle.onUnassigned(d.bookingId)),
    );
    queue.process<StatusChangeJob>(
      OUTBOX_TOPIC.bookingStatusChanged,
      counted(OUTBOX_TOPIC.bookingStatusChanged, (d) => this.lifecycle.onStatusChanged(d)),
    );
  }
}

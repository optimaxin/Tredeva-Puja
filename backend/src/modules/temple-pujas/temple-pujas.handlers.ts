import { Injectable } from '@nestjs/common';
import { OUTBOX_TOPIC, RECONCILE_EVERY_MS, SCHEDULED_JOB } from '../../workers/outbox-topics.js';
import type { JobQueue } from '../../queue/job-queue.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { TempleBookingJobs } from './temple-booking-jobs.service.js';

interface BookingJob {
  bookingId: string;
}

/** Queue handlers of slice 7b (registered by `WorkersModule`). The outbox topics become queue jobs of the same name. */
@Injectable()
export class TemplePujaHandlers implements WorkerRegistrar {
  constructor(private readonly jobs: TempleBookingJobs) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<BookingJob>(
      OUTBOX_TOPIC.templeBookingExpireHold,
      counted(OUTBOX_TOPIC.templeBookingExpireHold, (d) => this.jobs.expireHold(d.bookingId)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.templeBookingConfirmed,
      counted(OUTBOX_TOPIC.templeBookingConfirmed, (d) => this.jobs.confirmed(d.bookingId)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.templeBookingTransferSync,
      counted(OUTBOX_TOPIC.templeBookingTransferSync, (d) => this.jobs.transferSync(d.bookingId)),
    );
    queue.process<BookingJob>(
      OUTBOX_TOPIC.templeBookingLateRefund,
      counted(OUTBOX_TOPIC.templeBookingLateRefund, (d) => this.jobs.lateRefund(d.bookingId)),
    );
    queue.process<object>(
      SCHEDULED_JOB.templePujasReconcile,
      counted(SCHEDULED_JOB.templePujasReconcile, async () => void (await this.jobs.reconcile())),
    );
  }

  /** The hourly pass, next to the Phase 5 and chadawa ones (same switch: on outside dev unless RECONCILIATION_ENABLED). */
  async schedule(queue: JobQueue): Promise<void> {
    await queue.repeat(SCHEDULED_JOB.templePujasReconcile, RECONCILE_EVERY_MS);
  }
}

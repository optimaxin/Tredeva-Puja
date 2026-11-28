import { Injectable } from '@nestjs/common';
import type {
  WorkerRegistrar,
  WorkerRegistrationContext,
} from '../../workers/worker-registrar.js';
import { NOTIFY_DELIVER_JOB } from './constants.js';
import { NotificationDeliveryService } from './notification-delivery.service.js';

/** Registers `notify.deliver` with the worker runner. */
@Injectable()
export class NotificationsHandlers implements WorkerRegistrar {
  constructor(private readonly delivery: NotificationDeliveryService) {}

  register({ queue, counted }: WorkerRegistrationContext): void {
    queue.process<{ notificationId: string }>(
      NOTIFY_DELIVER_JOB,
      counted(NOTIFY_DELIVER_JOB, (d, ctx) => this.delivery.deliver(d.notificationId, ctx)),
    );
  }
}

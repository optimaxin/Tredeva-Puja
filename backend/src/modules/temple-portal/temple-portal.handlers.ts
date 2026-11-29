import { Injectable } from '@nestjs/common';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import type { WorkerRegistrar, WorkerRegistrationContext } from '../../workers/worker-registrar.js';
import { TemplePortalJobs } from './temple-portal-jobs.service.js';

interface RequestJob {
  requestId: string;
}
interface SlotCancelJob {
  slotId: string;
  actorId: string;
}

/** Queue handlers of the temple portal (registered by `WorkersModule`). The outbox topics become queue jobs of the same name. */
@Injectable()
export class TemplePortalHandlers implements WorkerRegistrar {
  constructor(private readonly jobs: TemplePortalJobs) {}

  register(ctx: WorkerRegistrationContext): void {
    const { queue } = ctx;
    const counted = ctx.counted.bind(ctx);
    queue.process<RequestJob>(
      OUTBOX_TOPIC.templePortalRequestFiled,
      counted(OUTBOX_TOPIC.templePortalRequestFiled, (d) => this.jobs.requestFiled(d.requestId)),
    );
    queue.process<RequestJob>(
      OUTBOX_TOPIC.templePortalRequestDecided,
      counted(OUTBOX_TOPIC.templePortalRequestDecided, (d) =>
        this.jobs.requestDecided(d.requestId),
      ),
    );
    queue.process<SlotCancelJob>(
      OUTBOX_TOPIC.templePortalSlotCancelRefund,
      counted(
        OUTBOX_TOPIC.templePortalSlotCancelRefund,
        async (d) => void (await this.jobs.slotCancelRefund(d.slotId, d.actorId)),
      ),
    );
  }
}

import { Inject, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { JOB_QUEUE, type JobQueue } from '../../queue/job-queue.js';
import { AuthModule } from '../auth/auth.module.js';
import { DispatchDataModule } from '../dispatch/dispatch-data.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { TransitionObservers } from '../bookings/transition-observers.js';
import { InboundRegistry } from '../realtime/inbound.js';
import { CLIENT_EVENT } from '../realtime/realtime.constants.js';
import { TrustModule } from '../trust/trust.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { ChatDataModule } from './chat-data.module.js';
import { PanditChatController, ChatController } from './chat.controllers.js';
import { ChatService, CHAT_RATE } from './chat.service.js';
import { ChatLifecycle } from './chat-lifecycle.js';
import { chatSendEventSchema } from './dto/schemas.js';

import { CHAT_CLOSE_JOB, CHAT_PURGE_JOB, CHAT_SWEEP_JOB } from './chat-lifecycle.js';
const SWEEP_EVERY_MS = 30 * 60_000;

/** Booking chat: socket + REST over one service, the contact detector, close/purge timers (delayed jobs). */
@Module({
  imports: [
    AuthModule,
    BookingsModule,
    ChatDataModule,
    TrustModule,
    IdentityDataModule,
    DispatchDataModule,
  ],
  controllers: [ChatController, PanditChatController],
  providers: [ChatService, ChatLifecycle],
  exports: [ChatService, ChatDataModule],
})
export class ChatModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly chat: ChatService,
    private readonly lifecycle: ChatLifecycle,
    private readonly registry: InboundRegistry,
    private readonly observers: TransitionObservers,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      event: CLIENT_EVENT.chatSend,
      schema: chatSendEventSchema,
      // The service enforces 20 messages / minute / user (CHAT_RATE_LIMITED); this only bounds raw event spam.
      limit: { max: CHAT_RATE.max * 3, windowMs: 60_000 },
      handle: async (ctx, { bookingId, body, clientId }) => ({
        ok: true,
        message: await this.chat.send(ctx.user, bookingId, { body, clientId }),
      }),
    });
    this.observers.register((n) => this.lifecycle.onTransition(n));
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queue.process<{ bookingId: string }>(CHAT_CLOSE_JOB, async (d) => {
      await this.chat.closeIfDue(d.bookingId);
    });
    this.queue.process<{ bookingId: string }>(CHAT_PURGE_JOB, async (d) => {
      await this.chat.purgeIfDue(d.bookingId);
    });
    this.queue.process(CHAT_SWEEP_JOB, async () => {
      await this.chat.sweepPurge();
    });
    if (this.env.WORKERS_ENABLED) await this.queue.repeat(CHAT_SWEEP_JOB, SWEEP_EVERY_MS);
  }
}

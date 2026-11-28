import { Module } from '@nestjs/common';
import { CHAT_REPOSITORY } from './chat.repository.js';
import { DrizzleChatRepository } from './drizzle/drizzle-chat.repository.js';

/** Persistence for chat, bound to the interface (tests override CHAT_REPOSITORY). Trust reads messages through it. */
@Module({
  providers: [{ provide: CHAT_REPOSITORY, useClass: DrizzleChatRepository }],
  exports: [CHAT_REPOSITORY],
})
export class ChatDataModule {}

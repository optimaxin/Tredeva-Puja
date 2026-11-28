import { Body, Controller, Get, HttpCode, Param, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { ChatService } from './chat.service.js';
import {
  bookingIdParamSchema,
  chatMessageListSchema,
  chatMessageSchema,
  messageListQuerySchema,
  sendMessageSchema,
  type MessageListQuery,
  type SendMessageBody,
} from './dto/schemas.js';

const idPipe = new ZodValidationPipe(bookingIdParamSchema);
const queryPipe = new ZodValidationPipe(messageListQuerySchema);
const bodyPipe = new ZodValidationPipe(sendMessageSchema);

/** Customer side of the booking chat (HTTP fallback next to `chat.send`). Someone else's booking is a 404. */
@ApiTags('chat')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('bookings/:id/chat/messages')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  @ApiOperation({ summary: 'Chat messages, newest page first (masked for the recipient). Cursor loads older ones.' })
  @ZodOk(chatMessageListSchema)
  list(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Query(queryPipe) q: MessageListQuery) {
    return this.chat.list(user, id, q, 'customer');
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send a message. 409 CHAT_CLOSED, 429 CHAT_RATE_LIMITED.' })
  @ZodBody(sendMessageSchema)
  @ZodOk(chatMessageSchema)
  send(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(bodyPipe) body: SendMessageBody) {
    return this.chat.send(user, id, body, 'customer');
  }
}

/** Pandit side: only the assigned pandit (404 JOB_NOT_FOUND for anyone else). */
@ApiTags('chat')
@ApiBearerAuth()
@Roles('pandit')
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/jobs/:bookingId/chat/messages')
export class PanditChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  @ApiOperation({ summary: 'Chat messages of one of my jobs, newest page first' })
  @ZodOk(chatMessageListSchema)
  list(@CurrentUser() user: AuthUser, @Param('bookingId', idPipe) id: string, @Query(queryPipe) q: MessageListQuery) {
    return this.chat.list(user, id, q, 'pandit');
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send a message. 409 CHAT_CLOSED, 429 CHAT_RATE_LIMITED.' })
  @ZodBody(sendMessageSchema)
  @ZodOk(chatMessageSchema)
  send(@CurrentUser() user: AuthUser, @Param('bookingId', idPipe) id: string, @Body(bodyPipe) body: SendMessageBody) {
    return this.chat.send(user, id, body, 'pandit');
  }
}

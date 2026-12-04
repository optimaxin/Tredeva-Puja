import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Optional,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { MAX_PUSH_TOKENS_PER_USER, NOTIFICATIONS_DEFAULT_LIMIT } from './constants.js';
import {
  idParamSchema,
  notificationListQuerySchema,
  notificationListSchema,
  pushTokenBodySchema,
  pushTokenDeleteSchema,
  type NotificationListQuery,
  type PushTokenBody,
} from './dto/schemas.js';
import { notificationNotFound } from './errors.js';
import { toNotificationView } from './notifications.service.js';
import {
  NOTIFICATIONS_REPOSITORY,
  type NotificationsRepository,
} from './repositories/notifications.repository.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** The signed-in user's push tokens and in-app notifications (owner-scoped: another user's id is a 404). */
@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me')
export class MeNotificationsController {
  private readonly clock: Clock;

  constructor(
    @Inject(NOTIFICATIONS_REPOSITORY) private readonly repo: NotificationsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  @Post('push-tokens')
  @HttpCode(204)
  @ApiOperation({ summary: 'Register (or refresh) this device for push (web, android or ios)' })
  @ZodBody(pushTokenBodySchema)
  async register(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(pushTokenBodySchema)) body: PushTokenBody,
    @Headers('user-agent') userAgent?: string,
  ): Promise<void> {
    await this.repo.upsertPushToken(
      user.id,
      body.token,
      userAgent?.slice(0, 300) ?? null,
      this.clock(),
      MAX_PUSH_TOKENS_PER_USER,
      body.platform,
    );
  }

  @Delete('push-tokens')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop web push on this browser (own tokens only)' })
  @ZodBody(pushTokenDeleteSchema)
  async unregister(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(pushTokenDeleteSchema)) body: { token: string },
  ): Promise<void> {
    await this.repo.deletePushToken(user.id, body.token);
  }

  @Get('notifications')
  @ApiOperation({ summary: 'My notifications, newest first, with the unread count' })
  @ZodOk(notificationListSchema)
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(notificationListQuerySchema)) q: NotificationListQuery,
  ) {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: NOTIFICATIONS_DEFAULT_LIMIT,
      maxLimit: 50,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const [rows, unread, me] = await Promise.all([
      this.repo.listForUser(user.id, { after: page.after, limit: page.fetchLimit }),
      this.repo.countUnread(user.id),
      this.users.findById(user.id),
    ]);
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.record.id }));
    return {
      items: built.items.map((r) => toNotificationView(r.record, me?.locale ?? 'en')),
      nextCursor: built.nextCursor,
      unread,
    };
  }

  // Declared before `:id/read` for readability; the paths cannot collide ("read-all" has no second segment).
  @Post('notifications/read-all')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark every notification read' })
  async readAll(@CurrentUser() user: AuthUser): Promise<void> {
    await this.repo.markAllRead(user.id, this.clock());
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark one notification read (404 for someone else\'s)' })
  async read(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string): Promise<void> {
    if (!(await this.repo.markRead(user.id, id, this.clock()))) throw notificationNotFound();
  }
}

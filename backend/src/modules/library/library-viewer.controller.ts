import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Public } from '../auth/decorators.js';
import {
  bookmarkBodySchema,
  bookmarkListSchema,
  bookmarkParamsSchema,
  bookmarkViewSchema,
  continueListSchema,
  myBookmarkListSchema,
  playbackBodySchema,
  playbackSchema,
  progressBodySchema,
  progressViewSchema,
  slugSchema,
  streamTokenSchema,
  type BookmarkBody,
  type ProgressBody,
} from './dto/schemas.js';
import { LibraryViewerService } from './library-viewer.service.js';
import { OptionalUserResolver } from './optional-user.js';

const slugPipe = new ZodValidationPipe(slugSchema);
const MINUTE = 60_000;

/** Viewer routes: everything is `no-store` and keyed by the caller's own account. */
@ApiTags('library')
@UseInterceptors(NoStoreInterceptor)
@Controller('library')
export class LibraryViewerController {
  constructor(
    private readonly viewer: LibraryViewerService,
    private readonly optionalUser: OptionalUserResolver,
  ) {}

  /** Public route (anonymous viewers may play a FREE video); a premium video needs a valid login and the entitlement. */
  @Public()
  @Post('videos/:slug/playback')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: MINUTE } })
  @ApiOperation({
    summary:
      'Authorise playback: free video -> public master URL; premium -> 4 h signed path-token URL. 401, 402 PREMIUM_REQUIRED, 404, 503 LIBRARY_NOT_CONFIGURED.',
  })
  @ZodBody(playbackBodySchema)
  @ZodOk(playbackSchema)
  async playback(
    @Param('slug', slugPipe) slug: string,
    @Body(new ZodValidationPipe(playbackBodySchema)) _body: unknown,
    @Req() req: Request,
  ) {
    const user = await this.optionalUser.resolve(req);
    return this.viewer.playback(slug, user);
  }

  @ApiBearerAuth()
  @Post('videos/:slug/stream-token')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: MINUTE } })
  @ApiOperation({
    summary:
      'A fresh short-lived Cloudflare Stream token for a premium video (entitlement checked per request). 401, 402 PREMIUM_REQUIRED, 404 STREAM_NOT_AVAILABLE when the video is not served from Stream.',
  })
  @ZodOk(streamTokenSchema)
  streamToken(@CurrentUser() user: AuthUser, @Param('slug', slugPipe) slug: string) {
    return this.viewer.streamToken(slug, user);
  }

  @ApiBearerAuth()
  @Get('videos/:slug/progress')
  @ApiOperation({ summary: 'Your resume point for a video (zeros when none)' })
  @ZodOk(progressViewSchema)
  getProgress(@CurrentUser() user: AuthUser, @Param('slug', slugPipe) slug: string) {
    return this.viewer.getProgress(user, slug);
  }

  @ApiBearerAuth()
  @Put('videos/:slug/progress')
  @ApiOperation({
    summary:
      'Save your position (the client sends it at most every 10 s). completed once >= 95 % of the server duration; never un-completes. 402 for a premium video without the entitlement.',
  })
  @ZodBody(progressBodySchema)
  @ZodOk(progressViewSchema)
  putProgress(
    @CurrentUser() user: AuthUser,
    @Param('slug', slugPipe) slug: string,
    @Body(new ZodValidationPipe(progressBodySchema)) body: ProgressBody,
  ) {
    return this.viewer.putProgress(user, slug, body);
  }

  @ApiBearerAuth()
  @Get('videos/:slug/bookmarks')
  @ApiOperation({ summary: 'Your bookmarks on a video, by position' })
  @ZodOk(bookmarkListSchema)
  listBookmarks(@CurrentUser() user: AuthUser, @Param('slug', slugPipe) slug: string) {
    return this.viewer.listBookmarks(user, slug);
  }

  @ApiBearerAuth()
  @Post('videos/:slug/bookmarks')
  @ApiOperation({ summary: 'Add a bookmark (at most 100 per user). 409 BOOKMARK_LIMIT.' })
  @ZodBody(bookmarkBodySchema)
  @ZodCreated(bookmarkViewSchema)
  addBookmark(
    @CurrentUser() user: AuthUser,
    @Param('slug', slugPipe) slug: string,
    @Body(new ZodValidationPipe(bookmarkBodySchema)) body: BookmarkBody,
  ) {
    return this.viewer.addBookmark(user, slug, body);
  }

  @ApiBearerAuth()
  @Delete('videos/:slug/bookmarks/:bookmarkId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete one of your bookmarks (404 for anyone else’s)' })
  @ApiNoContentResponse()
  async deleteBookmark(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookmarkParamsSchema))
    params: { slug: string; bookmarkId: string },
  ): Promise<void> {
    await this.viewer.deleteBookmark(user, params.slug, params.bookmarkId);
  }

  @ApiBearerAuth()
  @Get('me/continue')
  @ApiOperation({
    summary: 'Videos you started and have not finished, most recent first (up to 12)',
  })
  @ZodOk(continueListSchema)
  continueWatching(@CurrentUser() user: AuthUser) {
    return this.viewer.continueWatching(user);
  }

  @ApiBearerAuth()
  @Get('me/bookmarks')
  @ApiOperation({ summary: 'All your bookmarks with their videos, newest first' })
  @ZodOk(myBookmarkListSchema)
  myBookmarks(@CurrentUser() user: AuthUser) {
    return this.viewer.myBookmarks(user);
  }
}

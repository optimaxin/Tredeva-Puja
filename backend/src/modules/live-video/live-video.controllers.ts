import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Public, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  adminListQuerySchema,
  consentBodySchema,
  idParamSchema,
  liveTokenSchema,
  liveViewSchema,
  networkCheckBodySchema,
  networkCheckResultSchema,
  reasonBodySchema,
  recordingLinkSchema,
  tokenBodyInputSchema,
  tokenBodySchema,
  tokenQuerySchema,
  type AdminListQuery,
  type ConsentBody,
  type NetworkCheckBody,
  type ReasonBody,
  type TokenBody,
  type TokenQuery,
} from './dto/schemas.js';
import { LiveKitWebhookService, type LiveKitWebhookReceipt } from './livekit-webhook.service.js';
import { LiveVideoAdminService } from './live-video-admin.service.js';
import { LiveVideoService } from './live-video.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const tokenBodyPipe = new ZodValidationPipe(tokenBodyInputSchema);
const tokenQueryPipe = new ZodValidationPipe(tokenQuerySchema);
const consentPipe = new ZodValidationPipe(consentBodySchema);
const networkPipe = new ZodValidationPipe(networkCheckBodySchema);

const audioOnly = (body: TokenBody, query: TokenQuery): boolean =>
  body.audioOnly ?? query.audioOnly === 'true';

const TOKEN_SUMMARY =
  "Mint a LiveKit token for this online booking's video room (microphone + camera; microphone only with audioOnly). 409 LIVE_NOT_OPEN (details.opensAt) outside the join window, 409 LIVE_NOT_ONLINE_BOOKING, 503 LIVE_NOT_CONFIGURED.";

/** Live video for the booking's customer (and, for status and the network check, its pandit): docs/PHASE8_CONTRACT.md. */
@ApiTags('live')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('bookings/:id/live')
export class LiveVideoController {
  constructor(private readonly live: LiveVideoService) {}

  @Get()
  @ApiOperation({
    summary: 'Live session status, join window and recording consent (customer or assigned pandit)',
  })
  @ZodOk(liveViewSchema)
  status(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.live.status(user, id);
  }

  @Post('token')
  @HttpCode(200)
  @ApiOperation({ summary: TOKEN_SUMMARY })
  @ZodBody(tokenBodySchema)
  @ZodOk(liveTokenSchema)
  token(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(tokenBodyPipe) body: TokenBody,
    @Query(tokenQueryPipe) query: TokenQuery,
  ) {
    return this.live.issueToken(user, id, 'customer', audioOnly(body, query));
  }

  @Post('network-check')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Store the pre-call network probe; answers the recommended mode (a hint, never an access check)',
  })
  @ZodBody(networkCheckBodySchema)
  @ZodOk(networkCheckResultSchema)
  networkCheck(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(networkPipe) body: NetworkCheckBody,
  ) {
    return this.live.networkCheck(user, id, body);
  }

  @Put('recording-consent')
  @ApiOperation({
    summary:
      "Give or withdraw the customer's recording consent. 409 LIVE_ALREADY_STARTED once live, 409 LIVE_RECORDING_DISABLED.",
  })
  @ZodBody(consentBodySchema)
  @ZodOk(liveViewSchema)
  consent(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(consentPipe) body: ConsentBody,
  ) {
    return this.live.setConsent(user, id, 'customer', body);
  }

  @Get('recording')
  @ApiOperation({
    summary:
      'A 15-minute signed link to the private recording (customer only). 404 RECORDING_NOT_AVAILABLE.',
  })
  @ZodOk(recordingLinkSchema)
  recording(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.live.recordingLink(user, id);
  }
}

@ApiTags('live')
@ApiBearerAuth()
@Roles('pandit')
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/jobs/:bookingId/live')
export class PanditLiveVideoController {
  constructor(private readonly live: LiveVideoService) {}

  @Post('token')
  @HttpCode(200)
  @ApiOperation({ summary: TOKEN_SUMMARY })
  @ZodBody(tokenBodySchema)
  @ZodOk(liveTokenSchema)
  token(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', idPipe) id: string,
    @Body(tokenBodyPipe) body: TokenBody,
    @Query(tokenQueryPipe) query: TokenQuery,
  ) {
    return this.live.issueToken(user, id, 'pandit', audioOnly(body, query));
  }

  @Put('recording-consent')
  @ApiOperation({
    summary: "Give or withdraw the pandit's recording consent. 409 LIVE_ALREADY_STARTED once live.",
  })
  @ZodBody(consentBodySchema)
  @ZodOk(liveViewSchema)
  consent(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', idPipe) id: string,
    @Body(consentPipe) body: ConsentBody,
  ) {
    return this.live.setConsent(user, id, 'pandit', body);
  }
}

/**
 * LiveKit's server-to-server callback. No auth: the signed JWT over the raw body is the credential (see
 * `verifyLiveKitWebhook`). Bounded rate limit so forged calls cannot hammer signature checks unchecked.
 */
@ApiTags('webhooks')
@Public()
@Controller('webhooks')
export class LiveKitWebhooksController {
  constructor(private readonly webhooks: LiveKitWebhookService) {}

  @Post('livekit')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  livekit(
    @Req() req: Request,
    @Headers('authorization') authorization?: string,
  ): Promise<LiveKitWebhookReceipt> {
    return this.webhooks.receive(req.body as unknown, authorization);
  }
}

/** `/admin/live-sessions` (`bookings.manage`; admin / super_admin hold it implicitly). Every write is audited. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('bookings.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/live-sessions')
export class LiveVideoAdminController {
  constructor(private readonly admin: LiveVideoAdminService) {}

  @Get()
  @ApiOperation({
    summary: 'Live sessions (filters: state, date = IST day of the booking), newest first',
  })
  list(@Query(new ZodValidationPipe(adminListQuerySchema)) q: AdminListQuery) {
    return this.admin.list(q);
  }

  @Get(':bookingId')
  @ApiOperation({
    summary: 'One session: events, network checks and recording state (never the file or a link)',
  })
  get(@Param('bookingId', idPipe) bookingId: string) {
    return this.admin.get(bookingId);
  }

  @Post(':bookingId/recording/delete')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Delete the recording now (reason required; audited). 404 RECORDING_NOT_AVAILABLE, 503 RECORDING_STORAGE_UNAVAILABLE.',
  })
  @ZodBody(reasonBodySchema)
  async deleteRecording(
    @CurrentUser() actor: AuthUser,
    @Param('bookingId', idPipe) bookingId: string,
    @Body(new ZodValidationPipe(reasonBodySchema)) body: ReasonBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.deleteRecording(actor, bookingId, body.reason, audit.meta);
    audit.markCommitted();
    return r;
  }
}

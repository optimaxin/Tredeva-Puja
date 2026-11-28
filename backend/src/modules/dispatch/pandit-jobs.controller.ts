import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import { RequestCtx } from '../bookings/request-context.js';
import type { RequestContext } from '../bookings/bookings.service.js';
import {
  emptyBodySchema,
  idParamSchema,
  jobDetailSchema,
  jobListQuerySchema,
  jobListSchema,
  offerListSchema,
  rejectBodySchema,
  startBodySchema,
  type JobListQueryInput,
  type RejectBody,
  type StartBody,
} from './dto/schemas.js';
import { PanditJobsService } from './pandit-jobs.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** Pandit job routes: approved pandits only, owner-scoped (someone else's job is a 404), never cached. */
@ApiTags('pandit')
@ApiBearerAuth()
@Roles('pandit')
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/jobs')
export class PanditJobsController {
  constructor(private readonly jobs: PanditJobsService) {}

  // `offers` routes come before `:bookingId` so they are not captured by it.
  @Get('offers')
  @ApiOperation({ summary: 'My live offers (offered and not expired)' })
  @ZodOk(offerListSchema)
  offers(@CurrentUser() user: AuthUser) {
    return this.jobs.offers(user);
  }

  @Post('offers/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an offer. 409 OFFER_EXPIRED, OFFER_TAKEN, PANDIT_UNAVAILABLE.' })
  @ZodBody(emptyBodySchema)
  @ZodOk(jobDetailSchema)
  accept(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(emptyBodySchema)) _body: object,
  ) {
    return this.jobs.accept(user, id);
  }

  @Post('offers/:id/reject')
  @HttpCode(204)
  @ApiOperation({ summary: 'Reject an offer with a reason' })
  @ZodBody(rejectBodySchema)
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(rejectBodySchema)) body: RejectBody,
  ): Promise<void> {
    await this.jobs.reject(user, id, body);
  }

  @Get()
  @ApiOperation({ summary: 'My jobs: today, upcoming or past' })
  @ZodOk(jobListSchema)
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(jobListQuerySchema)) q: JobListQueryInput,
  ) {
    return this.jobs.list(user, q);
  }

  @Get(':bookingId')
  @ApiOperation({ summary: 'One job (404 unless it is assigned to me)' })
  @ZodOk(jobDetailSchema)
  detail(@CurrentUser() user: AuthUser, @Param('bookingId', idPipe) id: string) {
    return this.jobs.detail(user, id);
  }

  @Post(':bookingId/depart')
  @HttpCode(200)
  @ApiOperation({ summary: 'I am on my way (assigned -> en route)' })
  @ZodBody(emptyBodySchema)
  @ZodOk(jobDetailSchema)
  depart(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', idPipe) id: string,
    @Body(new ZodValidationPipe(emptyBodySchema)) _body: object,
    @RequestCtx() ctx: RequestContext,
  ) {
    return this.jobs.act(user, id, 'depart', undefined, ctx.requestId);
  }

  @Post(':bookingId/arrive')
  @HttpCode(200)
  @ApiOperation({ summary: 'I have arrived (en route -> arrived)' })
  @ZodBody(emptyBodySchema)
  @ZodOk(jobDetailSchema)
  arrive(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', idPipe) id: string,
    @Body(new ZodValidationPipe(emptyBodySchema)) _body: object,
    @RequestCtx() ctx: RequestContext,
  ) {
    return this.jobs.act(user, id, 'arrive', undefined, ctx.requestId);
  }

  @Post(':bookingId/start')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start the puja with the customer\'s door OTP. 409 OTP_INVALID (attemptsLeft), 423 OTP_LOCKED.',
  })
  @ZodBody(startBodySchema)
  @ZodOk(jobDetailSchema)
  start(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', idPipe) id: string,
    @Body(new ZodValidationPipe(startBodySchema)) body: StartBody,
    @RequestCtx() ctx: RequestContext,
  ) {
    return this.jobs.act(user, id, 'start', body, ctx.requestId);
  }

  @Post(':bookingId/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'The puja is done (in progress -> completed)' })
  @ZodBody(emptyBodySchema)
  @ZodOk(jobDetailSchema)
  complete(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', idPipe) id: string,
    @Body(new ZodValidationPipe(emptyBodySchema)) _body: object,
    @RequestCtx() ctx: RequestContext,
  ) {
    return this.jobs.act(user, id, 'complete', undefined, ctx.requestId);
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Public, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  adminReviewsQuerySchema,
  callsQuerySchema,
  configBodySchema,
  createReviewSchema,
  idParamSchema,
  outcomeBodySchema,
  publicReviewsQuerySchema,
  reasonBodySchema,
  reviewViewSchema,
  scriptBodySchema,
  type AdminReviewsQuery,
  type CallsQuery,
  type ConfigBody,
  type CreateReviewBody,
  type OutcomeBody,
  type PublicReviewsQuery,
  type ReasonBody,
  type ScriptBody,
} from './dto/schemas.js';
import { ReviewCallsService } from './review-calls.service.js';
import { ReviewsAdminService } from './reviews-admin.service.js';
import { ReviewsService } from './reviews.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** The booking's customer: write and read its review. docs/PHASE9_CONTRACT.md, 9a decision 5. */
@ApiTags('reviews')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('reviews/tags')
  @ApiOperation({ summary: 'The fixed review-tag catalogue with English and Hindi labels' })
  tags() {
    return this.reviews.tags();
  }

  @Post('bookings/:id/review')
  @ApiOperation({
    summary:
      "Review a completed booking (its customer only, within 14 days). 409 REVIEW_NOT_ALLOWED / REVIEW_WINDOW_CLOSED / REVIEW_EXISTS. Moves the booking to 'reviewed'.",
  })
  @ZodBody(createReviewSchema)
  @ZodCreated(reviewViewSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(createReviewSchema)) body: CreateReviewBody,
  ) {
    return this.reviews.create(user, id, body);
  }

  @Get('bookings/:id/review')
  @ApiOperation({ summary: "The booking's review (404 when none, or when the booking is not yours)" })
  @ZodOk(reviewViewSchema)
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.reviews.get(user, id);
  }
}

/** Public: a pandit's published reviews (customer first name only) with the rating aggregate. */
@ApiTags('reviews')
@Controller('pandits/:id/reviews')
export class PublicReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: "A pandit's published reviews, newest first, with count, average and per-star counts" })
  list(
    @Param('id', idPipe) id: string,
    @Query(new ZodValidationPipe(publicReviewsQuerySchema)) q: PublicReviewsQuery,
  ) {
    return this.reviews.publicList(id, q);
  }
}

/** `/admin/reviews*`, `/admin/review-script`, `/admin/review-calls*` (`reviews.manage`). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('reviews.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin')
export class ReviewsAdminController {
  constructor(
    private readonly admin: ReviewsAdminService,
    private readonly calls: ReviewCallsService,
  ) {}

  // ---- reviews (`reviews/config` is registered before `reviews/:id/...`)
  @Get('reviews/config')
  @ApiOperation({ summary: 'Review credit config (points per published review; isPlaceholder while unconfirmed)' })
  config() {
    return this.admin.config();
  }

  @Put('reviews/config')
  @ApiOperation({ summary: 'Save a new config version (audited)' })
  @ZodBody(configBodySchema)
  async saveConfig(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(configBodySchema)) body: ConfigBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.saveConfig(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('reviews')
  @ApiOperation({ summary: 'Reviews (filters: rating, status, panditId; cursor pagination)' })
  list(@Query(new ZodValidationPipe(adminReviewsQuerySchema)) q: AdminReviewsQuery) {
    return this.admin.list(q);
  }

  @Post('reviews/:id/hide')
  @HttpCode(200)
  @ApiOperation({ summary: 'Hide a review (reason required, audited); removes it from the pandit aggregate' })
  @ZodBody(reasonBodySchema)
  async hide(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(reasonBodySchema)) body: ReasonBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.hide(actor, id, body.reason, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post('reviews/:id/restore')
  @HttpCode(200)
  @ApiOperation({ summary: 'Restore a hidden review (audited)' })
  async restore(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.restore(actor, id, audit.meta);
    audit.markCommitted();
    return r;
  }

  // ---- call script
  @Get('review-script')
  @ApiOperation({ summary: 'The active review-call script (versioned)' })
  script() {
    return this.admin.script();
  }

  @Put('review-script')
  @ApiOperation({ summary: 'Save a new script version (audited); calls store the version they used' })
  @ZodBody(scriptBodySchema)
  async saveScript(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(scriptBodySchema)) body: ScriptBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.saveScript(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  // ---- review calls
  @Get('review-calls')
  @ApiOperation({
    summary:
      'Review-call queue sorted by due_by (filters: status, overdue, assignee=me|<id>). Customer first name and masked phone only for the assigned caller of an in-progress call.',
  })
  listCalls(@CurrentUser() actor: AuthUser, @Query(new ZodValidationPipe(callsQuerySchema)) q: CallsQuery) {
    return this.calls.list(actor, q);
  }

  @Get('review-calls/:id')
  @ApiOperation({ summary: 'One review call' })
  getCall(@CurrentUser() actor: AuthUser, @Param('id', idPipe) id: string) {
    return this.calls.get(actor, id);
  }

  @Post('review-calls/:id/claim')
  @HttpCode(200)
  @ApiOperation({ summary: 'Claim a pending call (compare-and-set; 409 REVIEW_CALL_NOT_PENDING if taken). Returns the script.' })
  async claim(@CurrentUser() actor: AuthUser, @Param('id', idPipe) id: string, @Audit() audit: AuditRecorder) {
    const r = await this.calls.claim(actor, id);
    audit.record({ action: 'review_call.claim', targetType: 'review_call', targetId: id });
    return r;
  }

  @Post('review-calls/:id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Put your in-progress call back in the queue' })
  async release(@CurrentUser() actor: AuthUser, @Param('id', idPipe) id: string, @Audit() audit: AuditRecorder) {
    const r = await this.calls.release(actor, id);
    audit.record({ action: 'review_call.release', targetType: 'review_call', targetId: id });
    return r;
  }

  @Post('review-calls/:id/skip')
  @HttpCode(200)
  @ApiOperation({ summary: 'Skip a pending or in-progress call (no outcome)' })
  async skip(@CurrentUser() actor: AuthUser, @Param('id', idPipe) id: string, @Audit() audit: AuditRecorder) {
    const r = await this.calls.skip(actor, id);
    audit.record({ action: 'review_call.skip', targetType: 'review_call', targetId: id });
    return r;
  }

  @Post('review-calls/:id/outcome')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Record the call outcome (assigned caller only). contactSharedOffPlatform raises a high trust flag, askedExtraMoney a normal one; an unreached call counts an attempt (3 = unreachable).',
  })
  @ZodBody(outcomeBodySchema)
  async outcome(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(outcomeBodySchema)) body: OutcomeBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.calls.outcome(actor, id, body, audit.meta);
    // Ids and flags only: the free-text notes never go into the audit log.
    audit.record({
      action: 'review_call.outcome',
      targetType: 'review_call',
      targetId: id,
      after: {
        reached: body.reached,
        contactSharedOffPlatform: body.contactSharedOffPlatform ?? null,
        askedExtraMoney: body.askedExtraMoney ?? null,
      },
    });
    return r;
  }
}

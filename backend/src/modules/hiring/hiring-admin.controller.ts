import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import type { Page } from '../../common/pagination/index.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { documentSummarySchema } from '../pandits/dto/schemas.js';
import {
  accountCreatedSchema,
  adminDocParamsSchema,
  adminHiringDetailSchema,
  adminHiringPageSchema,
  createAccountSchema,
  documentUrlSchema,
  hiringCountsSchema,
  hiringTransitionSchema,
  idParamSchema,
  listHiringQuerySchema,
  passwordResetSchema,
  resetPasswordSchema,
  reviewHiringDocumentSchema,
  type AdminHiringDetail,
  type AdminHiringRow,
  type CreateAccountBody,
  type HiringTransitionBody,
  type ListHiringQuery,
  type ResetPasswordBody,
  type ReviewHiringDocumentInput,
} from './dto/schemas.js';
import { HiringAccountService } from './hiring-account.service.js';
import { HiringAdminService } from './hiring-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const docParamsPipe = new ZodValidationPipe(adminDocParamsSchema);

/**
 * Every mutation writes its admin_audit_log row in the SAME transaction as the change (the
 * repository does it) and then calls `audit.markCommitted()`. Viewing a KYC document is audited
 * before the URL is minted. Creating an account and resetting a password hand out credentials: the
 * password is returned once in the response and never reaches the audit row.
 */
@ApiTags('admin')
@ApiBearerAuth()
// Staff reach this controller with explicit per-route permissions (every route below declares one;
// a test enforces it). admin / super_admin hold every permission.
@Roles('admin', 'super_admin', 'staff')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/hiring')
export class AdminHiringController {
  constructor(
    private readonly admin: HiringAdminService,
    private readonly accounts: HiringAccountService,
  ) {}

  @Get()
  @RequirePermissions('hiring.view')
  @ApiOperation({
    summary:
      'Hiring applications. status=submitted is the review queue (oldest first); otherwise newest first. q = name prefix or reference code.',
  })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1..50, default 20' })
  @ZodOk(adminHiringPageSchema)
  list(
    @Query(new ZodValidationPipe(listHiringQuerySchema)) query: ListHiringQuery,
  ): Promise<Page<AdminHiringRow>> {
    return this.admin.list(query);
  }

  // Declared before ':id' so "counts" is not parsed as an id.
  @Get('counts')
  @RequirePermissions('hiring.view')
  @ApiOperation({ summary: 'Applications per status (queue badges)' })
  @ZodOk(hiringCountsSchema)
  counts() {
    return this.admin.counts();
  }

  @Get(':id')
  @RequirePermissions('hiring.view')
  @ApiOperation({ summary: 'One application with documents, timeline and the next actions' })
  @ZodOk(adminHiringDetailSchema)
  detail(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
  ): Promise<AdminHiringDetail> {
    return this.admin.detail(actor, id);
  }

  @Get(':id/documents/:docId/url')
  @RequirePermissions('hiring.view', 'hiring.documents')
  @ApiOperation({ summary: 'A 5-minute signed URL for one KYC document (the view is audited)' })
  @ZodOk(documentUrlSchema)
  documentUrl(
    @CurrentUser() actor: AuthUser,
    @Param(docParamsPipe) params: { id: string; docId: string },
    @Audit() audit: AuditRecorder,
  ) {
    return this.admin.documentUrl(actor, params.id, params.docId, audit.meta);
  }

  @Patch(':id/documents/:docId')
  @RequirePermissions('hiring.view', 'hiring.documents')
  @ApiOperation({ summary: 'Accept or reject a document' })
  @ZodBody(reviewHiringDocumentSchema)
  @ZodOk(documentSummarySchema)
  async reviewDocument(
    @CurrentUser() actor: AuthUser,
    @Param(docParamsPipe) params: { id: string; docId: string },
    @Body(new ZodValidationPipe(reviewHiringDocumentSchema)) body: ReviewHiringDocumentInput,
    @Audit() audit: AuditRecorder,
  ) {
    const doc = await this.admin.reviewDocument(actor, params.id, params.docId, body, audit.meta);
    audit.markCommitted();
    return doc;
  }

  @Post(':id/transitions')
  @RequirePermissions('hiring.view', 'hiring.review')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move an application through screening',
    description:
      'Actions: request_changes (note), schedule_interview (scheduledAt + meetUrl), pass, reject (note), reopen (note). 409 INVALID_TRANSITION / STATE_CHANGED.',
  })
  @ZodBody(hiringTransitionSchema)
  @ZodOk(adminHiringDetailSchema)
  async transition(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(hiringTransitionSchema)) body: HiringTransitionBody,
    @Audit() audit: AuditRecorder,
  ): Promise<AdminHiringDetail> {
    const detail = await this.admin.transition(actor, id, body, audit.meta);
    audit.markCommitted();
    return detail;
  }

  @Post(':id/create-account')
  @RequirePermissions('hiring.view', 'hiring.accounts')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Create the pandit account for a passed application (login email + temporary password)',
    description:
      'Creates the Firebase login, the user, the pandit role and the pandit profile at trial_puja. The temporary password is in this response ONLY: it is never stored or logged. 409 EMAIL_IN_USE / DOCUMENTS_NOT_ACCEPTED / INVALID_TRANSITION.',
  })
  @ZodBody(createAccountSchema)
  @ZodCreated(accountCreatedSchema)
  async createAccount(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(createAccountSchema)) body: CreateAccountBody,
    @Audit() audit: AuditRecorder,
  ) {
    const created = await this.accounts.create(actor, id, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Post(':id/reset-password')
  @RequirePermissions('hiring.view', 'hiring.accounts')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({
    summary: 'Issue a new temporary password for a created pandit account',
    description:
      'The password is in this response ONLY. The pandit must change it at next login (403 PASSWORD_CHANGE_REQUIRED until then).',
  })
  @ZodBody(resetPasswordSchema)
  @ZodOk(passwordResetSchema)
  async resetPassword(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.accounts.resetPassword(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }
}

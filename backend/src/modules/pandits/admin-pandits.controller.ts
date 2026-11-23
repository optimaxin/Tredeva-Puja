import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import type { Page } from '../../common/pagination/index.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { AdminPanditsService } from './admin-pandits.service.js';
import {
  adminDocParamsSchema,
  adminPanditDetailSchema,
  adminPanditPageSchema,
  bankStatusSchema,
  bankSummarySchema,
  documentSummarySchema,
  documentUrlSchema,
  idParamSchema,
  listPanditsQuerySchema,
  panditCountsSchema,
  reviewDocumentSchema,
  transitionSchema,
  type AdminPanditDetail,
  type AdminPanditRow,
  type BankStatusBody,
  type ListPanditsQuery,
  type ReviewDocumentInput,
  type TransitionInput,
} from './dto/schemas.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const docParamsPipe = new ZodValidationPipe(adminDocParamsSchema);

/**
 * Every mutation here writes its admin_audit_log row in the SAME transaction as the change (the
 * repository does it) and then calls `audit.markCommitted()`. Viewing a KYC document is audited
 * before the URL is minted.
 */
@ApiTags('admin')
@ApiBearerAuth()
// Staff reach this controller with explicit per-route permissions (every route below declares one;
// a test enforces it). admin / super_admin hold every permission.
@Roles('admin', 'super_admin', 'staff')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/pandits')
export class AdminPanditsController {
  constructor(private readonly admin: AdminPanditsService) {}

  @Get()
  @RequirePermissions('pandits.view')
  @ApiOperation({
    summary:
      'Pandit applications. status=documents_submitted is the review queue (oldest first); otherwise newest first.',
  })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'q', required: false, description: 'name prefix' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1..50, default 20' })
  @ZodOk(adminPanditPageSchema)
  list(
    @Query(new ZodValidationPipe(listPanditsQuerySchema)) query: ListPanditsQuery,
  ): Promise<Page<AdminPanditRow>> {
    return this.admin.list(query);
  }

  // Declared before ':id' so "counts" is not parsed as an id.
  @Get('counts')
  @RequirePermissions('pandits.view')
  @ApiOperation({ summary: 'Applications per status (queue badges)' })
  @ZodOk(panditCountsSchema)
  counts() {
    return this.admin.counts();
  }

  @Get(':id')
  @RequirePermissions('pandits.view')
  @ApiOperation({ summary: 'One application with documents, timeline, training and policies' })
  @ZodOk(adminPanditDetailSchema)
  detail(@Param('id', idPipe) id: string): Promise<AdminPanditDetail> {
    return this.admin.detail(id);
  }

  @Get(':id/documents/:docId/url')
  @RequirePermissions('pandits.view', 'pandits.documents')
  @ApiOperation({
    summary: 'A 5-minute signed URL for one KYC document (the view is audited)',
  })
  @ZodOk(documentUrlSchema)
  documentUrl(
    @CurrentUser() actor: AuthUser,
    @Param(docParamsPipe) params: { id: string; docId: string },
    @Audit() audit: AuditRecorder,
  ) {
    return this.admin.documentUrl(actor, params.id, params.docId, audit.meta);
  }

  @Patch(':id/documents/:docId')
  @RequirePermissions('pandits.view', 'pandits.documents')
  @ApiOperation({ summary: 'Accept or reject a document' })
  @ZodBody(reviewDocumentSchema)
  @ZodOk(documentSummarySchema)
  async reviewDocument(
    @CurrentUser() actor: AuthUser,
    @Param(docParamsPipe) params: { id: string; docId: string },
    @Body(new ZodValidationPipe(reviewDocumentSchema)) body: ReviewDocumentInput,
    @Audit() audit: AuditRecorder,
  ) {
    const doc = await this.admin.reviewDocument(actor, params.id, params.docId, body, audit.meta);
    audit.markCommitted();
    return doc;
  }

  @Put(':id/bank/status')
  @RequirePermissions('pandits.view', 'pandits.review')
  @ApiOperation({
    summary: 'Mark the bank account verified or failed (manual, until Razorpay validation)',
  })
  @ZodBody(bankStatusSchema)
  @ZodOk(bankSummarySchema)
  async bankStatus(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(bankStatusSchema)) body: BankStatusBody,
    @Audit() audit: AuditRecorder,
  ) {
    const bank = await this.admin.setBankStatus(actor, id, body, audit.meta);
    audit.markCommitted();
    return bank;
  }

  // The permission for the REQUESTED action (review / approve / manage) is checked in the service.
  @Post(':id/transitions')
  @RequirePermissions('pandits.view')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move an application through the verification state machine',
    description:
      'Actions: request_changes, schedule_interview (scheduledAt + meetUrl), pass_interview, approve, reject, reopen, suspend, reinstate, deactivate. 409 INVALID_TRANSITION / STATE_CHANGED / APPROVAL_PREREQUISITES_UNMET.',
  })
  @ZodBody(transitionSchema)
  @ZodOk(adminPanditDetailSchema)
  async transition(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(transitionSchema)) body: TransitionInput,
    @Audit() audit: AuditRecorder,
  ): Promise<AdminPanditDetail> {
    const detail = await this.admin.transition(actor, id, body, audit.meta);
    audit.markCommitted();
    return detail;
  }
}

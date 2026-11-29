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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  adminRequestsQuerySchema,
  approveSchema,
  idParamSchema,
  issuePortalUserSchema,
  patchPortalUserSchema,
  rejectSchema,
  resetPortalPasswordSchema,
  templeIdParamSchema,
  templeUserParamsSchema,
  type AdminRequestsQuery,
  type ApproveBody,
  type IssuePortalUserBody,
  type PatchPortalUserBody,
  type RejectBody,
  type ResetPortalPasswordBody,
} from './dto/schemas.js';
import { TemplePortalAccountService } from './temple-portal-account.service.js';
import { TemplePortalRequestsService } from './temple-portal-requests.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const templePipe = new ZodValidationPipe(templeIdParamSchema);
const userPipe = new ZodValidationPipe(templeUserParamsSchema);

/** Credentials are handed out here: a hard limit of 10 issues / resets per hour (on top of the global default). */
const CREDENTIAL_THROTTLE = { default: { limit: 10, ttl: 3_600_000 } };

/**
 * Admin side of the temple portal (`temples.manage`; admin / super_admin hold it implicitly): portal logins per temple and
 * the change-request inbox. Every write commits its audit row in the same transaction as the change (the handlers then call
 * `markCommitted`). The temporary password is returned by `issue` and `reset-password` ONLY, once, and never reaches a log,
 * an audit row, an e-mail or a notification. Responses are `no-store`.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin')
export class TemplePortalAdminController {
  constructor(
    private readonly accounts: TemplePortalAccountService,
    private readonly requests: TemplePortalRequestsService,
  ) {}

  // ------------------------------------------------------------------------------------------ credentials
  @Get('temples/:templeId/portal-users')
  @ApiOperation({ summary: 'The portal users of a temple (email masked)' })
  listUsers(@Param(templePipe) p: { templeId: string }) {
    return this.accounts.list(p.templeId);
  }

  @Post('temples/:templeId/portal-users')
  @Throttle(CREDENTIAL_THROTTLE)
  @ApiOperation({
    summary: 'Issue a portal login (email + temporary password, role owner / manager / viewer)',
    description:
      'The temporary password is in this response ONLY: never stored, logged, audited or e-mailed. 409 EMAIL_IN_USE.',
  })
  @ZodBody(issuePortalUserSchema)
  async issue(
    @CurrentUser() actor: AuthUser,
    @Param(templePipe) p: { templeId: string },
    @Body(new ZodValidationPipe(issuePortalUserSchema)) body: IssuePortalUserBody,
    @Audit() audit: AuditRecorder,
  ) {
    const created = await this.accounts.issue(actor, p.templeId, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Post('temples/:templeId/portal-users/:userId/reset-password')
  @HttpCode(200)
  @Throttle(CREDENTIAL_THROTTLE)
  @ApiOperation({
    summary: 'A new one-time temporary password; the user must change it at next sign-in',
  })
  @ZodBody(resetPortalPasswordSchema)
  async resetPassword(
    @CurrentUser() actor: AuthUser,
    @Param(userPipe) p: { templeId: string; userId: string },
    @Body(new ZodValidationPipe(resetPortalPasswordSchema)) body: ResetPortalPasswordBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.accounts.resetPassword(actor, p.templeId, p.userId, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post('temples/:templeId/portal-users/:userId/disable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Disable a portal user: refused on their very next request' })
  async disable(
    @CurrentUser() actor: AuthUser,
    @Param(userPipe) p: { templeId: string; userId: string },
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.accounts.disable(actor, p.templeId, p.userId, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post('temples/:templeId/portal-users/:userId/enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Enable a disabled portal user again' })
  async enable(
    @CurrentUser() actor: AuthUser,
    @Param(userPipe) p: { templeId: string; userId: string },
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.accounts.enable(actor, p.templeId, p.userId, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Patch('temples/:templeId/portal-users/:userId')
  @ApiOperation({ summary: "Change a portal user's role or display name" })
  @ZodBody(patchPortalUserSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param(userPipe) p: { templeId: string; userId: string },
    @Body(new ZodValidationPipe(patchPortalUserSchema)) body: PatchPortalUserBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.accounts.update(actor, p.templeId, p.userId, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  // ------------------------------------------------------------------------------------------ request inbox
  @Get('temple-change-requests')
  @ApiOperation({
    summary:
      'Requests of all temples (?status=&templeId=): the pending queue is oldest first, the rest newest first',
  })
  listRequests(@Query(new ZodValidationPipe(adminRequestsQuerySchema)) q: AdminRequestsQuery) {
    return this.requests.adminList(q);
  }

  @Get('temple-change-requests/:id')
  @ApiOperation({ summary: 'One request with its payload, reason and decision' })
  getRequest(@Param('id', idPipe) id: string) {
    return this.requests.adminGet(id);
  }

  @Post('temple-change-requests/:id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Approve and apply a request. It is validated again against the current data: 409 TEMPLE_REQUEST_NOT_APPLICABLE leaves it pending; 409 TEMPLE_REQUEST_NOT_PENDING when already decided.',
  })
  @ZodBody(approveSchema)
  async approve(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(approveSchema)) body: ApproveBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.requests.approve(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post('temple-change-requests/:id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reject a request (the note is required and is e-mailed to the temple)',
  })
  @ZodBody(rejectSchema)
  async reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(rejectSchema)) body: RejectBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.requests.reject(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }
}

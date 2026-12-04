import { Body, Controller, Get, HttpCode, Param, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  flagIdSchema,
  flagListQuerySchema,
  resolveFlagSchema,
  trustFlagDetailSchema,
  trustFlagListSchema,
  trustFlagSchema,
  type FlagListQuery,
  type ResolveFlagBody,
} from './dto/schemas.js';
import { penaltyViewSchema, proposePenaltySchema, type ProposePenaltyBody } from './dto/ops-schemas.js';
import { PenaltyService } from './penalty.service.js';
import { TrustService } from './trust.service.js';

const idPipe = new ZodValidationPipe(flagIdSchema);

/** Admin trust queue. Needs `trust.review` (admin / super_admin hold it implicitly). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('trust.review')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/trust/flags')
export class TrustAdminController {
  constructor(
    private readonly trust: TrustService,
    private readonly penalties: PenaltyService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Trust flags, newest first (status, kind, subject pandit filters; cursor pagination)' })
  @ZodOk(trustFlagListSchema)
  list(@Query(new ZodValidationPipe(flagListQuerySchema)) q: FlagListQuery) {
    return this.trust.list(q);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One flag with the DECRYPTED original message. Audited as a read. 404 FLAG_NOT_FOUND.',
  })
  @ZodOk(trustFlagDetailSchema)
  detail(@CurrentUser() actor: AuthUser, @Param('id', idPipe) id: string, @Audit() audit: AuditRecorder) {
    return this.trust.detail(actor, id, audit.meta);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark a flag reviewed or dismissed (audited in the same transaction)' })
  @ZodBody(resolveFlagSchema)
  @ZodOk(trustFlagSchema)
  async resolve(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(resolveFlagSchema)) body: ResolveFlagBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.trust.resolve(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }

  @Post(':id/penalty')
  @ApiOperation({
    summary:
      'Propose a penalty from a REVIEWED flag (needs trust.review). 409 FLAG_NOT_REVIEWED, FLAG_NOT_ABOUT_PANDIT, PENALTY_EXISTS. A different admin with payouts.manage decides it.',
  })
  @ZodBody(proposePenaltySchema)
  @ZodOk(penaltyViewSchema)
  async propose(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(proposePenaltySchema)) body: ProposePenaltyBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.penalties.propose(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }
}

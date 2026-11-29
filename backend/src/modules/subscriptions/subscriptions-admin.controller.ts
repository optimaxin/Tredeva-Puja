import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  adminCancelSchema,
  adminListQuerySchema,
  createGrantSchema,
  grantsQuerySchema,
  idParamSchema,
  type AdminCancelBody,
  type AdminListQueryInput,
  type CreateGrantBody,
  type GrantsQuery,
} from './dto/schemas.js';
import { SubscriptionsAdminService } from './subscriptions-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** `/admin/subscriptions/*` (`subscriptions.manage`). `plans` routes are registered before `:id`. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('subscriptions.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/subscriptions')
export class SubscriptionsAdminController {
  constructor(private readonly admin: SubscriptionsAdminService) {}

  @Get('plans')
  @ApiOperation({ summary: 'All plans with their gateway sync state' })
  plans() {
    return this.admin.plans();
  }

  @Post('plans/sync')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Create the missing Razorpay plans (plans are immutable there) and record their ids; a synced plan is only compared. Audited.',
  })
  async sync(@CurrentUser() actor: AuthUser, @Audit() audit: AuditRecorder) {
    const r = await this.admin.syncPlans(actor, audit.meta);
    // One audit row per created plan was committed with its change.
    audit.markCommitted();
    return r;
  }

  @Get()
  @ApiOperation({ summary: 'Subscriptions (filters: status, userId, plan; cursor pagination)' })
  list(@Query(new ZodValidationPipe(adminListQuerySchema)) q: AdminListQueryInput) {
    return this.admin.list(q);
  }

  @Get(':id')
  @ApiOperation({ summary: "One subscription with its plan, charges and the user's entitlement" })
  get(@Param('id', idPipe) id: string) {
    return this.admin.get(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a subscription at the gateway (audited, reason optional)' })
  @ZodBody(adminCancelSchema)
  async cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(adminCancelSchema)) body: AdminCancelBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.cancel(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }
}

/** `/admin/premium-grants` (`subscriptions.manage`): complimentary premium, with a reason and who granted it. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('subscriptions.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/premium-grants')
export class PremiumGrantsAdminController {
  constructor(private readonly admin: SubscriptionsAdminService) {}

  @Get()
  @ApiOperation({ summary: 'Grants, newest first (revoked ones included); filter by userId' })
  list(@Query(new ZodValidationPipe(grantsQuerySchema)) q: GrantsQuery) {
    return this.admin.listGrants(q);
  }

  @Post()
  @ApiOperation({ summary: 'Grant complimentary premium until a date (max 5 years). Audited.' })
  @ZodBody(createGrantSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createGrantSchema)) body: CreateGrantBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.createGrant(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiOperation({ summary: 'Revoke a grant (the row is kept). Audited; idempotent.' })
  async revoke(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.admin.revokeGrant(actor, id, audit.meta);
    audit.markCommitted();
  }
}

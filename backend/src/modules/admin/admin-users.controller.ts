import { Controller, Delete, Get, Param, Put, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import type { Page } from '../../common/pagination/index.js';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { Role } from '../../db/schema/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { AdminUsersService } from './admin-users.service.js';
import { Audit, type AuditRecorder } from './audit/audit-context.js';
import { AdminAuditInterceptor } from './audit/admin-audit.interceptor.js';
import {
  adminUserPageSchema,
  listUsersQuerySchema,
  roleParamSchema,
  rolesResponseSchema,
  userIdParamSchema,
  type AdminUserRow,
  type ListUsersQuery,
} from './dto.js';

const userIdPipe = new ZodValidationPipe(userIdParamSchema);
const rolePipe = new ZodValidationPipe(roleParamSchema);

/**
 * Every non-GET route here is audited: role changes commit their own audit row transactionally
 * (and call `markCommitted()`); AdminAuditInterceptor is the safety net for anything else.
 */
@ApiTags('admin')
@ApiBearerAuth()
// Class-level: staff may reach the controller; each route below states exactly what it needs.
@Roles('admin', 'super_admin', 'staff')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin')
export class AdminUsersController {
  constructor(private readonly admin: AdminUsersService) {}

  @Get('users')
  @RequirePermissions('users.view')
  @ApiOperation({ summary: 'List users (newest first, cursor pagination). PII is masked.' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1..100, default 20' })
  @ApiQuery({ name: 'role', required: false })
  @ZodOk(adminUserPageSchema)
  list(
    @Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery,
  ): Promise<Page<AdminUserRow>> {
    return this.admin.list(query);
  }

  // Roles are never delegable: admin / super_admin only (staff get 403 even with users.view).
  @Put('users/:id/roles/:role')
  @Roles('admin', 'super_admin')
  @ApiOperation({
    summary:
      'Grant a role. admin/super_admin need a super_admin; pandit/temple_admin need an admin.',
  })
  @ZodOk(rolesResponseSchema)
  async grant(
    @CurrentUser() actor: AuthUser,
    @Param('id', userIdPipe) id: string,
    @Param('role', rolePipe) role: Role,
    @Audit() audit: AuditRecorder,
  ): Promise<{ roles: Role[] }> {
    const { roles } = await this.admin.grantRole(actor, id, role, audit.meta);
    // The audit row was committed in the same transaction as the role change.
    audit.markCommitted();
    return { roles };
  }

  @Delete('users/:id/roles/:role')
  @Roles('admin', 'super_admin')
  @ApiOperation({
    summary:
      'Revoke a role (same privilege rules). customer cannot be removed; nobody removes their own super_admin.',
  })
  @ZodOk(rolesResponseSchema)
  async revoke(
    @CurrentUser() actor: AuthUser,
    @Param('id', userIdPipe) id: string,
    @Param('role', rolePipe) role: Role,
    @Audit() audit: AuditRecorder,
  ): Promise<{ roles: Role[] }> {
    const { roles } = await this.admin.revokeRole(actor, id, role, audit.meta);
    // The audit row was committed in the same transaction as the role change.
    audit.markCommitted();
    return { roles };
  }
}

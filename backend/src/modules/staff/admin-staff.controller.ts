import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import type { Page } from '../../common/pagination/index.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import {
  addStaffSchema,
  listStaffQuerySchema,
  permissionsResponseSchema,
  setPermissionsSchema,
  staffMemberSchema,
  staffPageSchema,
  userIdParamSchema,
  type AddStaffBody,
  type ListStaffQuery,
  type SetPermissionsBody,
  type StaffMember,
} from './dto/schemas.js';
import { StaffService } from './staff.service.js';

const userIdPipe = new ZodValidationPipe(userIdParamSchema);

/**
 * Staff and their feature access. Admin / super_admin ONLY: staff cannot reach any of this, even
 * with every permission ticked (there is deliberately no permission for it). Every mutation commits
 * its audit row in the same transaction as the change and calls `audit.markCommitted()`.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/staff')
export class AdminStaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @ApiOperation({ summary: 'Staff members and their feature permissions (newest first)' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1..100, default 20' })
  @ZodOk(staffPageSchema)
  list(
    @Query(new ZodValidationPipe(listStaffQuerySchema)) query: ListStaffQuery,
  ): Promise<Page<StaffMember>> {
    return this.staff.list(query);
  }

  @Post()
  @ApiOperation({
    summary:
      'Make an existing user (found by email) a staff member with a set of features. 404 USER_NOT_FOUND, 409 ALREADY_STAFF / ALREADY_ADMIN.',
  })
  @ZodBody(addStaffSchema)
  @ZodCreated(staffMemberSchema)
  async add(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(addStaffSchema)) body: AddStaffBody,
    @Audit() audit: AuditRecorder,
  ): Promise<StaffMember> {
    const member = await this.staff.add(actor, body, audit.meta);
    audit.markCommitted();
    return member;
  }

  @Put(':userId/permissions')
  @ApiOperation({ summary: 'Replace the staff member’s feature set (may be empty)' })
  @ZodBody(setPermissionsSchema)
  @ZodOk(staffMemberSchema)
  async setPermissions(
    @CurrentUser() actor: AuthUser,
    @Param('userId', userIdPipe) userId: string,
    @Body(new ZodValidationPipe(setPermissionsSchema)) body: SetPermissionsBody,
    @Audit() audit: AuditRecorder,
  ): Promise<StaffMember> {
    const member = await this.staff.setPermissions(actor, userId, body, audit.meta);
    audit.markCommitted();
    return member;
  }

  @Delete(':userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove staff access: the staff role and every permission' })
  @ApiNoContentResponse()
  async remove(
    @CurrentUser() actor: AuthUser,
    @Param('userId', userIdPipe) userId: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.staff.remove(actor, userId, audit.meta);
    audit.markCommitted();
  }
}

/** What the signed-in staff member or admin may do (the UI builds its sidebar from this). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@UseInterceptors(NoStoreInterceptor)
@Controller('admin/permissions')
export class AdminPermissionsController {
  @Get()
  @ApiOperation({ summary: 'My effective feature permissions' })
  @ZodOk(permissionsResponseSchema)
  mine(@CurrentUser() user: AuthUser) {
    return { permissions: user.permissions };
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { AdminContentService } from './admin-content.service.js';
import {
  adminPolicyListSchema,
  adminPolicySchema,
  adminTrainingListSchema,
  adminTrainingModuleSchema,
  createModuleSchema,
  createPolicySchema,
  updateModuleSchema,
  type AdminPolicy,
  type AdminTrainingModule,
  type CreateModuleInput,
  type CreatePolicyInput,
  type UpdateModuleInput,
} from './dto/admin-content-schemas.js';
import { idParamSchema } from './dto/schemas.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** Training modules and quizzes. Needs `training.manage`. The quiz here INCLUDES the answers. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('training.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/training/modules')
export class AdminTrainingController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({ summary: 'Active training modules in order, quizzes with correct answers' })
  @ZodOk(adminTrainingListSchema)
  list(): Promise<{ items: AdminTrainingModule[] }> {
    return this.content.listModules();
  }

  @Post()
  @ApiOperation({ summary: 'Create a module (video + optional quiz). 409 SLUG_TAKEN.' })
  @ZodBody(createModuleSchema)
  @ZodCreated(adminTrainingModuleSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createModuleSchema)) body: CreateModuleInput,
    @Audit() audit: AuditRecorder,
  ): Promise<AdminTrainingModule> {
    const created = await this.content.createModule(actor, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a module. `quiz: null` makes it video-only.' })
  @ZodBody(updateModuleSchema)
  @ZodOk(adminTrainingModuleSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateModuleSchema)) body: UpdateModuleInput,
    @Audit() audit: AuditRecorder,
  ): Promise<AdminTrainingModule> {
    const updated = await this.content.updateModule(actor, id, body, audit.meta);
    audit.markCommitted();
    return updated;
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Retire a module (soft delete; pandit progress is kept)' })
  @ApiNoContentResponse()
  async remove(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.content.deleteModule(actor, id, audit.meta);
    audit.markCommitted();
  }
}

/** Policy versions. Needs `policies.manage`. Policies are immutable: a change is a new version. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('policies.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/policies')
export class AdminPoliciesController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({ summary: 'Every version of every policy' })
  @ZodOk(adminPolicyListSchema)
  list(): Promise<{ items: AdminPolicy[] }> {
    return this.content.listPolicies();
  }

  @Post()
  @ApiOperation({
    summary:
      'Publish the next version of a policy kind. Pandits must acknowledge the latest version of every required kind.',
  })
  @ZodBody(createPolicySchema)
  @ZodCreated(adminPolicySchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createPolicySchema)) body: CreatePolicyInput,
    @Audit() audit: AuditRecorder,
  ): Promise<AdminPolicy> {
    const created = await this.content.createPolicy(actor, body, audit.meta);
    audit.markCommitted();
    return created;
  }
}

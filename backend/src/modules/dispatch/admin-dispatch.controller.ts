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
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { AdminDispatchService } from './admin-dispatch.service.js';
import {
  adminQueueQuerySchema,
  emptyBodySchema,
  idParamSchema,
  otpResetBodySchema,
  unassignBodySchema,
  type AdminQueueQueryInput,
  type OtpResetBody,
  type UnassignBody,
} from './dto/schemas.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** Admin dispatch routes (`dispatch.manage`; admin / super_admin hold it implicitly). Every write is audited atomically. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('dispatch.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/dispatch')
export class AdminDispatchController {
  constructor(private readonly admin: AdminDispatchService) {}

  @Get('queue')
  @ApiOperation({ summary: 'Bookings that need a pandit: manual runs, or confirmed and inside the dispatch window' })
  queue(@Query(new ZodValidationPipe(adminQueueQuerySchema)) q: AdminQueueQueryInput) {
    return this.admin.queue(q);
  }

  @Get('bookings/:id')
  @ApiOperation({ summary: 'A booking\'s runs, offers timeline and today\'s ranked candidates with scores' })
  view(@Param('id', idPipe) id: string) {
    return this.admin.view(id);
  }

  @Post('bookings/:id/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Force-start dispatch for a confirmed, unassigned booking. 409 DISPATCH_NOT_AVAILABLE.' })
  @ZodBody(emptyBodySchema)
  async start(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(emptyBodySchema)) _body: object,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.admin.forceStart(actor, id, audit.meta);
    audit.markCommitted();
    return result;
  }

  @Post('bookings/:id/unassign')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take the pandit off a pandit_assigned booking; dispatch restarts without them' })
  @ZodBody(unassignBodySchema)
  async unassign(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(unassignBodySchema)) body: UnassignBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.admin.unassign(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }
}

/** `POST /admin/bookings/:id/otp/reset` lives under the bookings prefix but needs `dispatch.manage`. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('dispatch.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/bookings')
export class AdminOtpController {
  constructor(private readonly admin: AdminDispatchService) {}

  @Post(':id/otp/reset')
  @HttpCode(204)
  @ApiOperation({ summary: 'New door OTP: unlocks the booking and clears the attempts (while the OTP is live)' })
  @ZodBody(otpResetBodySchema)
  async reset(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(otpResetBodySchema.default({}))) body: OtpResetBody,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.admin.resetOtp(actor, id, body, audit.meta);
    audit.markCommitted();
  }
}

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
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../../auth/decorators.js';
import {
  adminRefundListSchema,
  adminRefundSchema,
  approveRefundBodySchema,
  idParamSchema,
  refundListQuerySchema,
  rejectRefundBodySchema,
  type RefundListQueryInput,
  type RejectRefundBody,
} from '../dto/schemas.js';
import { AdminRefundsService } from './admin-refunds.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/**
 * Refund queue for admins. Needs `bookings.refund` (admin / super_admin hold it implicitly). Decisions commit their audit
 * row in the same transaction as the change (markCommitted).
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('bookings.refund')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/refunds')
export class AdminRefundsController {
  constructor(private readonly refunds: AdminRefundsService) {}

  @Get()
  @ApiOperation({ summary: 'Refunds, newest first (filter by status, e.g. pending_approval)' })
  @ZodOk(adminRefundListSchema)
  list(@Query(new ZodValidationPipe(refundListQuerySchema)) q: RefundListQueryInput) {
    return this.refunds.list(q);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Approve a refund that is pending_approval (it is then executed by a worker). 404 REFUND_NOT_FOUND, 409 REFUND_NOT_PENDING.',
  })
  @ZodBody(approveRefundBodySchema)
  @ZodOk(adminRefundSchema)
  async approve(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(approveRefundBodySchema)) _body: object,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.refunds.approve(actor, id, audit.meta);
    audit.markCommitted();
    return result;
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Reject a refund that is pending_approval. The booking keeps its status; an event notes it. 404 REFUND_NOT_FOUND, 409 REFUND_NOT_PENDING.',
  })
  @ZodBody(rejectRefundBodySchema)
  @ZodOk(adminRefundSchema)
  async reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(rejectRefundBodySchema)) body: RejectRefundBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.refunds.reject(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }
}

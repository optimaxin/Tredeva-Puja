import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { AdminBookingsService } from './admin-bookings.service.js';
import {
  adminBookingDetailSchema,
  adminBookingListQuerySchema,
  adminBookingListSchema,
  assignBodySchema,
  cancelBodySchema,
  adminRefundSchema,
  idParamSchema,
  manualRefundBodySchema,
  refundPreviewSchema,
  type AdminBookingListQueryInput,
  type AssignBody,
  type CancelBody,
  type ManualRefundBody,
} from './dto/schemas.js';
import { AdminRefundsService } from './refunds/admin-refunds.service.js';
import { z } from 'zod';

const idPipe = new ZodValidationPipe(idParamSchema);
const cancelResponse = z.object({
  booking: adminBookingDetailSchema,
  refundPreview: refundPreviewSchema,
});

/**
 * Admin booking routes. Need `bookings.manage` (admin / super_admin hold it implicitly). Every write commits its audit
 * row in the same transaction as the change (markCommitted).
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('bookings.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/bookings')
export class AdminBookingsController {
  constructor(
    private readonly bookings: AdminBookingsService,
    private readonly refunds: AdminRefundsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'All bookings (filter by status, code prefix, slot date range), newest first',
  })
  @ZodOk(adminBookingListSchema)
  list(@Query(new ZodValidationPipe(adminBookingListQuerySchema)) q: AdminBookingListQueryInput) {
    return this.bookings.list(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One booking with payments and the full event trail' })
  @ZodOk(adminBookingDetailSchema)
  get(@Param('id', idPipe) id: string) {
    return this.bookings.get(id);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Assign a pandit by hand (confirmed bookings only). 409 PANDIT_UNAVAILABLE on overlap, INVALID_TRANSITION.',
  })
  @ZodBody(assignBodySchema)
  @ZodOk(adminBookingDetailSchema)
  async assign(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(assignBodySchema)) body: AssignBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.bookings.assign(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a booking on behalf of the customer. 409 NOT_CANCELLABLE.' })
  @ZodBody(cancelBodySchema)
  @ZodOk(cancelResponse)
  async cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(cancelBodySchema)) body: CancelBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.bookings.cancel(actor, id, body, audit.meta);
    audit.markCommitted();
    return result;
  }

  @Post(':id/refund')
  @HttpCode(201)
  @RequirePermissions('bookings.refund')
  @Idempotent()
  @ApiOperation({
    summary:
      'Refund by hand (a quality issue). Above the policy threshold it waits for approval. 409 REFUND_EXCEEDS_CAPTURED, NOTHING_TO_REFUND.',
  })
  @ZodBody(manualRefundBodySchema)
  @ZodCreated(adminRefundSchema)
  async refund(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(manualRefundBodySchema)) body: ManualRefundBody,
    @Audit() audit: AuditRecorder,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const result = await this.refunds.manual(actor, id, body, audit.meta, idempotencyKey);
    audit.markCommitted();
    return result;
  }
}

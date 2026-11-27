import { Controller, Get, HttpCode, Param, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../../admin/audit/audit-context.js';
import { RequirePermissions, Roles } from '../../auth/decorators.js';
import {
  webhookEventIdSchema,
  webhookEventSchema,
  webhookListQuerySchema,
  webhookListSchema,
  type WebhookListQueryInput,
} from '../dto/schemas.js';
import { AdminPaymentsService } from './admin-payments.service.js';

/** Webhook triage for admins (permission bookings.manage). Replays are audited. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('bookings.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/payments/webhooks')
export class AdminPaymentsController {
  constructor(private readonly admin: AdminPaymentsService) {}

  @Get()
  @ApiOperation({
    summary: 'Stored payment webhooks, newest first (status: pending | failed | dead)',
  })
  @ZodOk(webhookListSchema)
  list(@Query(new ZodValidationPipe(webhookListQuerySchema)) q: WebhookListQueryInput) {
    return this.admin.list(q);
  }

  @Post(':id/replay')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Process a stored webhook event again (idempotent). 404 WEBHOOK_EVENT_NOT_FOUND.',
  })
  @ZodOk(z.object({ before: webhookEventSchema, after: webhookEventSchema }))
  async replay(
    @Param('id', new ZodValidationPipe(webhookEventIdSchema)) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.admin.replay(id);
    audit.record({
      action: 'payments.webhook.replay',
      targetType: 'payment_webhook_event',
      targetId: id,
      before: { status: result.before.status, attempts: result.before.attempts },
      after: { status: result.after.status },
    });
    return result;
  }
}

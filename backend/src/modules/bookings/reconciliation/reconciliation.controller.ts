import { Controller, Get, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../../admin/audit/audit-context.js';
import { RequirePermissions, Roles } from '../../auth/decorators.js';
import {
  reconRunListQuerySchema,
  reconRunListSchema,
  reconRunSchema,
  type ReconRunListQuery,
} from '../dto/schemas.js';
import type { ReconRunRecord } from '../repositories/records.js';
import { ReconciliationService } from './reconciliation.service.js';

const view = (r: ReconRunRecord, autoFixed: number | null) => ({
  id: r.id,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
  windowFrom: r.windowFrom.toISOString(),
  windowTo: r.windowTo.toISOString(),
  checked: r.checked,
  status: r.status,
  mismatches: r.mismatches,
  autoFixed,
});

/** Reconciliation for admins (permission bookings.manage). A manual run is audited. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('bookings.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/reconciliation')
export class ReconciliationController {
  constructor(private readonly recon: ReconciliationService) {}

  @Get('runs')
  @ApiOperation({ summary: 'Recent reconciliation runs, newest first' })
  @ZodOk(reconRunListSchema)
  async runs(@Query(new ZodValidationPipe(reconRunListQuerySchema)) q: ReconRunListQuery) {
    return { items: (await this.recon.list(q.limit)).map((r) => view(r, null)) };
  }

  @Post('run')
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Run reconciliation now (last 48 h). Repairs only missed captures; everything else is returned and stored as mismatches.',
  })
  @ZodOk(reconRunSchema)
  async run(@Audit() audit: AuditRecorder) {
    const { run, autoFixed } = await this.recon.run();
    audit.record({
      action: 'reconciliation.run',
      targetType: 'reconciliation_run',
      targetId: run.id,
      after: { status: run.status, mismatches: run.mismatches.length, autoFixed },
    });
    return view(run, autoFixed);
  }
}

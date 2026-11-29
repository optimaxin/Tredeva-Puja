import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Query,
  Res,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { settlementQuerySchema, type SettlementQuery } from './dto/schemas.js';
import { SettlementsService } from './settlements.service.js';

/** `GET /admin/settlements` and its CSV export (`temples.settlement`). Read-only; the export is audited by the service. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.settlement')
@UseInterceptors(NoStoreInterceptor)
@Controller('admin/settlements')
export class SettlementsController {
  constructor(private readonly settlements: SettlementsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Settlement report of one temple for an IST date range (?temple=&from=&to=, at most 92 days): totals, lines (chadawa and temple puja) and the provider drift list',
  })
  report(@Query(new ZodValidationPipe(settlementQuerySchema)) q: SettlementQuery) {
    return this.settlements.report(q);
  }

  // A literal path: registered next to `GET /` and never captured by anything else in this controller.
  @Get('export.csv')
  @ApiOperation({ summary: 'The same lines as a CSV (formula-injection safe). Audited.' })
  async exportCsv(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(settlementQuerySchema)) q: SettlementQuery,
    @Audit() audit: AuditRecorder,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { csv, filename } = await this.settlements.exportCsv(actor, q, audit.meta);
    res.setHeader('Cache-Control', 'private, no-store');
    const body = Buffer.from(csv, 'utf8');
    return new StreamableFile(body, {
      type: 'text/csv; charset=utf-8',
      length: body.length,
      disposition: `attachment; filename="${filename}"`,
    });
  }
}

const LOOKUP_PERMISSIONS = ['temples.manage', 'temples.settlement', 'chadawa.manage'] as const;

/**
 * `GET /admin/temples-lookup`: temple id and name only, for the settlement and chadawa filters. Any ONE of `temples.manage`,
 * `temples.settlement`, `chadawa.manage` is enough (the permission guard is all-of, so the check is made here).
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@UseInterceptors(NoStoreInterceptor)
@Controller('admin/temples-lookup')
export class TemplesLookupController {
  constructor(private readonly settlements: SettlementsService) {}

  @Get()
  @ApiOperation({ summary: 'Temples as { id, name } (read-only, for filters)' })
  lookup(@CurrentUser() actor: AuthUser) {
    if (!LOOKUP_PERMISSIONS.some((p) => actor.permissions.includes(p))) {
      throw new HttpException(
        {
          code: 'FORBIDDEN',
          message: 'You do not have access to this feature',
          details: { requiredAnyOf: LOOKUP_PERMISSIONS },
        },
        HttpStatus.FORBIDDEN,
      );
    }
    return this.settlements.lookup();
  }
}

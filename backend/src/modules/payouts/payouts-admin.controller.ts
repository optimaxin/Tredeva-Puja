import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  batchesQuerySchema,
  cancelBatchSchema,
  configBodySchema,
  deductionsQuerySchema,
  earningsQuerySchema,
  idParamSchema,
  ledgerQuerySchema,
  payoutsQuerySchema,
  waiveSchema,
} from './dto/schemas.js';
import { PayoutsService } from './payouts.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);
type Q<T extends z.ZodType> = z.infer<T>;

/**
 * `/admin/payouts/*` (`payouts.manage`). Money moves only through `POST batches/:id/approve`. Mutations write their audit
 * row in the same transaction as the change (the repository), so the interceptor is told it is committed.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('payouts.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/payouts')
export class PayoutsAdminController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('config')
  @ApiOperation({
    summary: 'Active payout config, its versions and whether it is still the placeholder',
  })
  config() {
    return this.payouts.config();
  }

  @Put('config')
  @ApiOperation({
    summary: 'Save a NEW config version (share bps, hold hours, minimum payout). Audited.',
  })
  async saveConfig(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(configBodySchema)) body: Q<typeof configBodySchema>,
    @Audit() audit: AuditRecorder,
  ) {
    const { note, ...data } = body;
    const r = await this.payouts.saveConfig(
      actor,
      { ...data, bonus: null },
      note ?? null,
      audit.meta,
    );
    audit.markCommitted();
    return r;
  }

  @Get('batches')
  @ApiOperation({ summary: 'Payout batches (filter status; cursor)' })
  batches(@Query(new ZodValidationPipe(batchesQuerySchema)) q: Q<typeof batchesQuerySchema>) {
    return this.payouts.batches(q);
  }

  @Post('batches')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Build a DRAFT batch now (nothing is sent). 409 NOTHING_TO_PAY when nobody qualifies.',
  })
  async build(@CurrentUser() actor: AuthUser, @Audit() audit: AuditRecorder) {
    const batch = await this.payouts.buildDraft(actor);
    audit.record({
      action: 'payouts.batch.build',
      targetType: 'payout_batch',
      targetId: batch.id,
      after: { payoutCount: batch.payoutCount, totalNetPaise: batch.totalNetPaise },
    });
    return batch;
  }

  @Get('batches/:id')
  @ApiOperation({ summary: 'One batch with its payouts' })
  batch(@Param('id', idPipe) id: string) {
    return this.payouts.batch(id);
  }

  @Post('batches/:id/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve a draft batch: only now are payouts sent. Audited.' })
  async approve(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.payouts.approve(actor, id, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post('batches/:id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel a DRAFT batch: earnings return to payable, deductions are released. Audited.',
  })
  async cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(cancelBatchSchema)) body: Q<typeof cancelBatchSchema>,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.payouts.cancel(actor, id, body.reason ?? null, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('payouts')
  @ApiOperation({ summary: 'Payouts (filters status, panditId, batchId; cursor)' })
  list(@Query(new ZodValidationPipe(payoutsQuerySchema)) q: Q<typeof payoutsQuerySchema>) {
    return this.payouts.payouts(q);
  }

  @Post('payouts/:id/retry')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Retry a failed payout (new idempotency key) or one stuck in sending (same key). Audited.',
  })
  async retry(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.payouts.retry(actor, id, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('earnings')
  @ApiOperation({ summary: 'Earnings (filters status, kind, panditId; cursor)' })
  earnings(@Query(new ZodValidationPipe(earningsQuerySchema)) q: Q<typeof earningsQuerySchema>) {
    return this.payouts.earnings(q);
  }

  @Get('deductions')
  @ApiOperation({ summary: 'Deductions (filters status, panditId; cursor)' })
  deductions(
    @Query(new ZodValidationPipe(deductionsQuerySchema)) q: Q<typeof deductionsQuerySchema>,
  ) {
    return this.payouts.deductions(q);
  }

  @Post('deductions/:id/waive')
  @HttpCode(200)
  @ApiOperation({ summary: 'Waive an open deduction (reason required). Audited.' })
  async waive(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(waiveSchema)) body: Q<typeof waiveSchema>,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.payouts.waive(actor, id, body.reason, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('ledger')
  @ApiOperation({ summary: 'Ledger entries, newest first (filters account, refId; cursor)' })
  ledger(@Query(new ZodValidationPipe(ledgerQuerySchema)) q: Q<typeof ledgerQuerySchema>) {
    return this.payouts.ledger(q);
  }

  @Get('ledger/balance')
  @ApiOperation({
    summary: 'Reconciliation: debit / credit per account kind and whether the ledger balances',
  })
  ledgerBalance() {
    return this.payouts.ledgerBalance();
  }
}

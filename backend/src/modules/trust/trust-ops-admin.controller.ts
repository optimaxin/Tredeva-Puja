import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  anomalyRunSchema,
  createShopSchema,
  decidePenaltySchema,
  idSchema,
  penaltyListQuerySchema,
  penaltyListSchema,
  penaltyViewSchema,
  shopListQuerySchema,
  shopListSchema,
  shopOutcomeSchema,
  shopViewSchema,
  trustRulesBodySchema,
  trustRulesViewSchema,
  type CreateShopBody,
  type DecidePenaltyBody,
  type PenaltyListQuery,
  type ShopListQuery,
  type ShopOutcomeBody,
  type TrustRulesBody,
} from './dto/ops-schemas.js';
import { MysteryShopService } from './mystery-shop.service.js';
import { PenaltyService } from './penalty.service.js';
import { TrustAnomalyService } from './trust-anomaly.service.js';
import { TrustRulesService } from './trust-rules.service.js';

const idPipe = new ZodValidationPipe(idSchema);

/** Trust v1 admin routes (mystery shops, penalties, rules, anomaly run). `trust.review`; deciding a penalty needs `payouts.manage`. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('trust.review')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/trust')
export class TrustOpsAdminController {
  constructor(
    private readonly shops: MysteryShopService,
    private readonly penalties: PenaltyService,
    private readonly rules: TrustRulesService,
    private readonly anomalies: TrustAnomalyService,
  ) {}

  // ------------------------------------------------------------------ rules
  @Get('rules')
  @ApiOperation({ summary: 'Active trust rules (anomaly thresholds, penalty amounts); isPlaceholder until saved' })
  @ZodOk(trustRulesViewSchema)
  getRules() {
    return this.rules.get();
  }

  @Put('rules')
  @ApiOperation({ summary: 'Save the rules as a new version (audited)' })
  @ZodBody(trustRulesBodySchema)
  @ZodOk(trustRulesViewSchema)
  async saveRules(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(trustRulesBodySchema)) body: TrustRulesBody,
    @Audit() audit: AuditRecorder,
  ) {
    const out = await this.rules.save(actor, body, audit.meta);
    audit.markCommitted();
    return out;
  }

  // -------------------------------------------------------------- anomalies
  @Post('anomalies/run')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run the anomaly jobs now. Idempotent per day (same dedupe keys as the nightly job).' })
  @ZodOk(anomalyRunSchema)
  async runAnomalies(@Audit() audit: AuditRecorder) {
    const out = await this.anomalies.run();
    audit.record({ action: 'trust.anomalies.run', targetType: 'trust_anomalies', after: out });
    return out;
  }

  // ---------------------------------------------------------- mystery shops
  @Post('mystery-shops')
  @ApiOperation({ summary: 'Assign a mystery shop (pandit, optional booking, shopper, due date, checklist)' })
  @ZodBody(createShopSchema)
  @ZodOk(shopViewSchema)
  async createShop(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createShopSchema)) body: CreateShopBody,
    @Audit() audit: AuditRecorder,
  ) {
    const out = await this.shops.create(actor, body, audit.meta);
    audit.markCommitted();
    return out;
  }

  @Get('mystery-shops')
  @ApiOperation({ summary: 'Mystery shops by due date (status, shopper, pandit filters; cursor)' })
  @ZodOk(shopListSchema)
  listShops(@Query(new ZodValidationPipe(shopListQuerySchema)) q: ShopListQuery) {
    return this.shops.list(q);
  }

  @Get('mystery-shops/:id')
  @ApiOperation({ summary: 'One mystery shop. 404 MYSTERY_SHOP_NOT_FOUND.' })
  @ZodOk(shopViewSchema)
  getShop(@Param('id', idPipe) id: string) {
    return this.shops.get(id);
  }

  @Post('mystery-shops/:id/outcome')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record pass | fail | inconclusive (fail raises a high mystery_shop flag). 403 NOT_YOUR_SHOP, 409.' })
  @ZodBody(shopOutcomeSchema)
  @ZodOk(shopViewSchema)
  async outcome(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(shopOutcomeSchema)) body: ShopOutcomeBody,
    @Audit() audit: AuditRecorder,
  ) {
    const out = await this.shops.record(actor, id, body, audit.meta);
    audit.markCommitted();
    return out;
  }

  @Post('mystery-shops/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an assigned mystery shop' })
  @ZodOk(shopViewSchema)
  async cancelShop(@CurrentUser() actor: AuthUser, @Param('id', idPipe) id: string, @Audit() audit: AuditRecorder) {
    const out = await this.shops.cancel(actor, id, audit.meta);
    audit.markCommitted();
    return out;
  }

  // -------------------------------------------------------------- penalties
  @Get('penalties')
  @ApiOperation({ summary: 'Penalties, newest first (status, pandit filters; cursor)' })
  @ZodOk(penaltyListSchema)
  listPenalties(@Query(new ZodValidationPipe(penaltyListQuerySchema)) q: PenaltyListQuery) {
    return this.penalties.list(q);
  }

  @Get('penalties/:id')
  @ApiOperation({ summary: 'One penalty. 404 PENALTY_NOT_FOUND.' })
  @ZodOk(penaltyViewSchema)
  getPenalty(@Param('id', idPipe) id: string) {
    return this.penalties.get(id);
  }

  @Post('penalties/:id/decide')
  @HttpCode(200)
  @RequirePermissions('payouts.manage')
  @ApiOperation({
    summary:
      'Approve or reject a proposed penalty (needs payouts.manage). 403 SELF_APPROVAL for the proposer, 409 PENALTY_NOT_PROPOSED.',
  })
  @ZodBody(decidePenaltySchema)
  @ZodOk(penaltyViewSchema)
  async decide(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(decidePenaltySchema)) body: DecidePenaltyBody,
    @Audit() audit: AuditRecorder,
  ) {
    const out = await this.penalties.decide(actor, id, body, audit.meta);
    audit.markCommitted();
    return out;
  }
}

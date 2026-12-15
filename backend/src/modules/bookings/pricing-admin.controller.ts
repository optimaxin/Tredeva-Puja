import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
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
import {
  cityBandListSchema,
  cityBandSchema,
  createCityBandSchema,
  createFestivalSurgeSchema,
  createShubhMuhuratSchema,
  shubhMuhuratListSchema,
  shubhMuhuratQuerySchema,
  shubhMuhuratSchema,
  updateShubhMuhuratSchema,
  type UpdateShubhMuhuratBody,
  festivalSurgeListSchema,
  festivalSurgeSchema,
  idParamSchema,
  pricingConfigResponseSchema,
  putPricingConfigSchema,
  putRefundPolicySchema,
  refundPolicyResponseSchema,
  updateCityBandSchema,
  updateFestivalSurgeSchema,
  type PutPricingConfigBody,
  type PutRefundPolicyBody,
  type UpdateCityBandBody,
  type UpdateFestivalSurgeBody,
} from './dto/schemas.js';
import type { CityBandInput, FestivalSurgeInput, ShubhMuhuratInput } from './pricing/config.js';
import { PricingAdminService } from './pricing-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/**
 * Admin pricing routes. Need `pricing.manage` (admin / super_admin hold it implicitly). Every write commits its audit
 * row in the same transaction as the change. Saving the config or the refund policy always creates a new version.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('pricing.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/pricing')
export class PricingAdminController {
  constructor(private readonly pricing: PricingAdminService) {}

  @Get('config')
  @ApiOperation({
    summary: 'The active pricing config (with its placeholder flag) and recent versions',
  })
  @ZodOk(pricingConfigResponseSchema)
  getConfig() {
    return this.pricing.getConfig();
  }

  @Put('config')
  @ApiOperation({
    summary:
      'Save a NEW pricing config version and activate it. Stays a placeholder unless confirmedByBusiness is true.',
  })
  @ZodBody(putPricingConfigSchema)
  @ZodOk(pricingConfigResponseSchema)
  async putConfig(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(putPricingConfigSchema)) body: PutPricingConfigBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.pricing.putConfig(actor, body, audit.meta);
    audit.markCommitted();
    return result;
  }

  @Get('refund-policy')
  @ApiOperation({ summary: 'The active refund policy and recent versions' })
  @ZodOk(refundPolicyResponseSchema)
  getRefundPolicy() {
    return this.pricing.getRefundPolicy();
  }

  @Put('refund-policy')
  @ApiOperation({ summary: 'Save a NEW refund policy version and activate it' })
  @ZodBody(putRefundPolicySchema)
  @ZodOk(refundPolicyResponseSchema)
  async putRefundPolicy(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(putRefundPolicySchema)) body: PutRefundPolicyBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.pricing.putRefundPolicy(actor, body, audit.meta);
    audit.markCommitted();
    return result;
  }

  // ------------------------------------------------------------------ city bands
  @Get('city-bands')
  @ApiOperation({ summary: 'City bands (pincode prefix / city / default) with their multipliers' })
  @ZodOk(cityBandListSchema)
  listBands() {
    return this.pricing.listCityBands();
  }

  @Post('city-bands')
  @ApiOperation({
    summary: 'Create a band. 409 CITY_BAND_EXISTS when an active band uses the same match.',
  })
  @ZodBody(createCityBandSchema)
  @ZodCreated(cityBandSchema)
  async createBand(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createCityBandSchema)) body: CityBandInput,
    @Audit() audit: AuditRecorder,
  ) {
    const created = await this.pricing.createCityBand(actor, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Patch('city-bands/:id')
  @ApiOperation({ summary: 'Change a band, its multiplier or active flag' })
  @ZodBody(updateCityBandSchema)
  @ZodOk(cityBandSchema)
  async updateBand(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateCityBandSchema)) body: UpdateCityBandBody,
    @Audit() audit: AuditRecorder,
  ) {
    const updated = await this.pricing.updateCityBand(actor, id, body, audit.meta);
    audit.markCommitted();
    return updated;
  }

  @Delete('city-bands/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a band' })
  @ApiNoContentResponse()
  async deleteBand(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.pricing.deleteCityBand(actor, id, audit.meta);
    audit.markCommitted();
  }

  // ------------------------------------------------------------------ festival surges
  @Get('festival-surges')
  @ApiOperation({ summary: 'The admin pricing calendar (not the Phase 4 festival content)' })
  @ZodOk(festivalSurgeListSchema)
  listSurges() {
    return this.pricing.listSurges();
  }

  @Post('festival-surges')
  @ApiOperation({
    summary: 'Create a surge window. 400 BAD_REFERENCE for an unknown puja or category.',
  })
  @ZodBody(createFestivalSurgeSchema)
  @ZodCreated(festivalSurgeSchema)
  async createSurge(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createFestivalSurgeSchema)) body: FestivalSurgeInput,
    @Audit() audit: AuditRecorder,
  ) {
    const created = await this.pricing.createSurge(actor, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Patch('festival-surges/:id')
  @ApiOperation({ summary: 'Edit a surge window' })
  @ZodBody(updateFestivalSurgeSchema)
  @ZodOk(festivalSurgeSchema)
  async updateSurge(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateFestivalSurgeSchema)) body: UpdateFestivalSurgeBody,
    @Audit() audit: AuditRecorder,
  ) {
    const updated = await this.pricing.updateSurge(actor, id, body, audit.meta);
    audit.markCommitted();
    return updated;
  }

  @Delete('festival-surges/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a surge window' })
  @ApiNoContentResponse()
  async deleteSurge(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.pricing.deleteSurge(actor, id, audit.meta);
    audit.markCommitted();
  }

  // ------------------------------------------------------------------ Shubh Muhurat
  @Get('shubh-muhurats')
  @ApiOperation({
    summary:
      'Auspicious windows (optionally of one puja). Slots inside one are highlighted and priced +6 % by default.',
  })
  @ZodOk(shubhMuhuratListSchema)
  listMuhurats(@Query(new ZodValidationPipe(shubhMuhuratQuerySchema)) q: { pujaTypeId?: string }) {
    return this.pricing.listMuhurats(q.pujaTypeId);
  }

  @Post('shubh-muhurats')
  @ApiOperation({
    summary: 'Create a Shubh Muhurat for one puja. 400 BAD_REFERENCE for an unknown puja.',
  })
  @ZodBody(createShubhMuhuratSchema)
  @ZodCreated(shubhMuhuratSchema)
  async createMuhurat(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createShubhMuhuratSchema)) body: ShubhMuhuratInput,
    @Audit() audit: AuditRecorder,
  ) {
    const created = await this.pricing.createMuhurat(actor, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Patch('shubh-muhurats/:id')
  @ApiOperation({ summary: 'Edit a Shubh Muhurat (name, window, premium, active)' })
  @ZodBody(updateShubhMuhuratSchema)
  @ZodOk(shubhMuhuratSchema)
  async updateMuhurat(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateShubhMuhuratSchema)) body: UpdateShubhMuhuratBody,
    @Audit() audit: AuditRecorder,
  ) {
    const updated = await this.pricing.updateMuhurat(actor, id, body, audit.meta);
    audit.markCommitted();
    return updated;
  }

  @Delete('shubh-muhurats/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a Shubh Muhurat' })
  @ApiNoContentResponse()
  async deleteMuhurat(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.pricing.deleteMuhurat(actor, id, audit.meta);
    audit.markCommitted();
  }
}

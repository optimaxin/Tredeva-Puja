import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
import {
  adjustStockSchema,
  createKitSchema,
  createPickupPointSchema,
  idParamSchema,
  issueUnitsSchema,
  kitQuerySchema,
  linkPujaSchema,
  pickupPointQuerySchema,
  receiveStockSchema,
  stockQuerySchema,
  unitQuerySchema,
  updateKitSchema,
  updatePickupPointSchema,
  voidUnitSchema,
  type AdjustStockBody,
  type CreateKitBody,
  type CreatePickupPointBody,
  type IssueUnitsBody,
  type KitQueryInput,
  type LinkPujaBody,
  type PickupPointQueryInput,
  type ReceiveStockBody,
  type StockQueryInput,
  type UnitQueryInput,
  type UpdateKitBody,
  type UpdatePickupPointBody,
  type VoidUnitBody,
} from './dto/schemas.js';
import { SamagriService } from './samagri.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/**
 * Admin samagri (`samagri.manage`; admin / super_admin hold it implicitly). Every write commits its audit row in the same
 * transaction as the change (the handlers then call `markCommitted`).
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('samagri.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/samagri')
export class SamagriAdminController {
  constructor(private readonly samagri: SamagriService) {}

  // ----------------------------------------------------------------------------- kits
  @Get('kits')
  @ApiOperation({ summary: 'Kits (?status=&cursor=), by SKU' })
  listKits(@Query(new ZodValidationPipe(kitQuerySchema)) q: KitQueryInput) {
    return this.samagri.listKits(q);
  }

  @Post('kits')
  @ApiOperation({ summary: 'Create a kit (draft). 409 KIT_SKU_TAKEN.' })
  @ZodBody(createKitSchema)
  async createKit(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createKitSchema)) body: CreateKitBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.createKit(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('kits/:id')
  getKit(@Param('id', idPipe) id: string) {
    return this.samagri.getKit(id);
  }

  @Patch('kits/:id')
  @ApiOperation({ summary: 'Edit a kit (name, items, price, status draft | active | retired)' })
  @ZodBody(updateKitSchema)
  async updateKit(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateKitSchema)) body: UpdateKitBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.updateKit(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Put('puja-types/:id/kit')
  @ApiOperation({ summary: 'Point a puja type at a kit (kitId) or clear it (null)' })
  @ZodBody(linkPujaSchema)
  async linkPuja(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(linkPujaSchema)) body: LinkPujaBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.linkPuja(actor, id, body.kitId, audit.meta);
    audit.markCommitted();
    return r;
  }

  // ----------------------------------------------------------------------------- pickup points
  @Get('pickup-points')
  listPickupPoints(@Query(new ZodValidationPipe(pickupPointQuerySchema)) q: PickupPointQueryInput) {
    return this.samagri.listPickupPoints(q);
  }

  @Post('pickup-points')
  @ZodBody(createPickupPointSchema)
  async createPickupPoint(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createPickupPointSchema)) body: CreatePickupPointBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.createPickupPoint(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Patch('pickup-points/:id')
  @ZodBody(updatePickupPointSchema)
  async updatePickupPoint(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updatePickupPointSchema)) body: UpdatePickupPointBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.updatePickupPoint(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  // ----------------------------------------------------------------------------- stock
  @Get('stock')
  listStock(@Query(new ZodValidationPipe(stockQuerySchema)) q: StockQueryInput) {
    return this.samagri.listStock(q);
  }

  @Post('stock/receive')
  @HttpCode(200)
  @ApiOperation({ summary: 'Receive kits into a pickup point (+quantity)' })
  @ZodBody(receiveStockSchema)
  async receive(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(receiveStockSchema)) body: ReceiveStockBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.receiveStock(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post('stock/adjust')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Signed correction with a mandatory note. 409 INSUFFICIENT_STOCK below zero.',
  })
  @ZodBody(adjustStockSchema)
  async adjust(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(adjustStockSchema)) body: AdjustStockBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.adjustStock(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  // ----------------------------------------------------------------------------- units
  @Get('units')
  listUnits(@Query(new ZodValidationPipe(unitQuerySchema)) q: UnitQueryInput) {
    return this.samagri.listUnits(q);
  }

  @Post('units')
  @ApiOperation({
    summary:
      'Issue N signed units for a kit at a pickup point (stock decremented atomically). 503 KIT_SIGNING_NOT_CONFIGURED, 409 INSUFFICIENT_STOCK.',
  })
  @ZodBody(issueUnitsSchema)
  async issue(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(issueUnitsSchema)) body: IssueUnitsBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.issueUnits(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('units/:id/label')
  @ApiOperation({ summary: 'JSON the frontend prints as a label (QR payload + text)' })
  label(@Param('id', idPipe) id: string) {
    return this.samagri.label(id);
  }

  @Post('units/:id/void')
  @HttpCode(200)
  @ZodBody(voidUnitSchema)
  async voidUnit(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(voidUnitSchema)) body: VoidUnitBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.samagri.voidUnit(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }
}

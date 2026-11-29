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
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { ChadawaAdminService } from './chadawa-admin.service.js';
import { ChadawaConfigService } from './chadawa-config.service.js';
import { ChadawaOfferingsAdminService } from './chadawa-offerings-admin.service.js';
import { ChadawaReceiptService } from './chadawa-receipt.service.js';
import { ChadawaRefundService } from './chadawa-refund.service.js';
import {
  adminListQuerySchema,
  createOfferingSchema,
  idParamSchema,
  offeringParamsSchema,
  putConfigSchema,
  refundBodySchema,
  updateOfferingSchema,
  type AdminListQueryInput,
  type CreateOfferingBody,
  type PutConfigBody,
  type RefundBody,
  type UpdateOfferingBody,
} from './dto/schemas.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** `GET|PUT /admin/chadawa/config` (`temples.manage`). Registered BEFORE `AdminChadawaController`, whose `:id` would capture `config`. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/chadawa/config')
export class ChadawaConfigController {
  constructor(private readonly config: ChadawaConfigService) {}

  @Get()
  @ApiOperation({
    summary:
      'The active convenience-fee configuration (with its placeholder flag) and recent versions',
  })
  get() {
    return this.config.get();
  }

  @Put()
  @ApiOperation({
    summary:
      'Save a NEW configuration version and activate it. It stays a placeholder unless confirmedByBusiness is true.',
  })
  @ZodBody(putConfigSchema)
  async put(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(putConfigSchema)) body: PutConfigBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.config.put(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }
}

/** `/admin/temples/:id/offerings` CRUD (`temples.manage`). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/temples/:id/offerings')
export class TempleOfferingsAdminController {
  constructor(private readonly offerings: ChadawaOfferingsAdminService) {}

  @Get()
  @ApiOperation({ summary: "A temple's chadawa offerings (active and inactive)" })
  list(@Param('id', idPipe) id: string) {
    return this.offerings.list(id);
  }

  @Post()
  @ApiOperation({
    summary: 'Create an offering: a fixed amount, or a custom amount inside [minPaise, maxPaise]',
  })
  @ZodBody(createOfferingSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(createOfferingSchema)) body: CreateOfferingBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.offerings.create(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Patch(':offeringId')
  @ApiOperation({ summary: 'Edit an offering (409 OFFERING_SLUG_TAKEN)' })
  @ZodBody(updateOfferingSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param(new ZodValidationPipe(offeringParamsSchema)) params: { id: string; offeringId: string },
    @Body(new ZodValidationPipe(updateOfferingSchema)) body: UpdateOfferingBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.offerings.update(actor, params.id, params.offeringId, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Delete(':offeringId')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiOperation({
    summary: 'Delete an offering that was never quoted or paid (409 OFFERING_IN_USE otherwise)',
  })
  async remove(
    @CurrentUser() actor: AuthUser,
    @Param(new ZodValidationPipe(offeringParamsSchema)) params: { id: string; offeringId: string },
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.offerings.remove(actor, params.id, params.offeringId, audit.meta);
    audit.markCommitted();
  }
}

/** The chadawa money trail (`chadawa.manage`): list, one, refund (transfer reversed FIRST), receipt resend. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('chadawa.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/chadawa')
export class AdminChadawaController {
  constructor(
    private readonly admin: ChadawaAdminService,
    private readonly refunds: ChadawaRefundService,
    private readonly receipts: ChadawaReceiptService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Chadawa offerings (?temple=&status=&cursor=), newest first, with the transfer and refund trail',
  })
  list(@Query(new ZodValidationPipe(adminListQuerySchema)) q: AdminListQueryInput) {
    return this.admin.list(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One chadawa with its transfer and refund trail' })
  get(@Param('id', idPipe) id: string) {
    return this.admin.get(id);
  }

  @Post(':id/refund')
  @HttpCode(200)
  @Idempotent()
  @ApiOperation({
    summary:
      'Refund the whole payment: the transfer to the temple is REVERSED first, and only then is the payment refunded. 502 TRANSFER_REVERSAL_FAILED (no refund issued), 409 CHADAWA_NOT_REFUNDABLE.',
  })
  @ZodBody(refundBodySchema)
  async refund(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(refundBodySchema)) body: RefundBody,
    @Audit() audit: AuditRecorder,
  ) {
    // The refund writes its own audit rows (reversal, completion or failure) in the same transactions as the changes.
    const r = await this.refunds.refund(actor, id, body.reason, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/receipt/resend')
  @HttpCode(200)
  @ApiOperation({ summary: 'E-mail the receipt again (issues it first if it is missing)' })
  async resend(@Param('id', idPipe) id: string, @Audit() audit: AuditRecorder) {
    const r = await this.receipts.resend(id);
    audit.record({
      action: 'chadawa.receipt.resend',
      targetType: 'chadawa_transaction',
      targetId: id,
    });
    return r;
  }
}

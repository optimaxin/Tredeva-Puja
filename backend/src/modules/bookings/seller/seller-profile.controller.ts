import { Body, Controller, Get, Put, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../../auth/decorators.js';
import { putSellerSchema, sellerSettingsSchema, type PutSellerBody } from './seller.dto.js';
import { SellerProfileService } from './seller-profile.service.js';

/**
 * Admin settings: the seller of record printed on GST invoices and credit notes. Needs `settings.manage` (admin /
 * super_admin hold it implicitly). The write commits its audit row (`settings.seller.update`) in the same transaction.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('settings.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/settings/seller')
export class SellerProfileController {
  constructor(private readonly seller: SellerProfileService) {}

  @Get()
  @ApiOperation({
    summary:
      'The seller of record (null until saved), where documents take it from, and sellerConfigured',
  })
  @ZodOk(sellerSettingsSchema)
  get() {
    return this.seller.getSettings();
  }

  @Put()
  @ApiOperation({
    summary: 'Save the seller of record (GSTIN shape and Indian state are validated)',
  })
  @ZodBody(putSellerSchema)
  @ZodOk(sellerSettingsSchema)
  async put(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(putSellerSchema)) body: PutSellerBody,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.seller.putSettings(actor, body, audit.meta);
    audit.markCommitted();
    return result;
  }
}

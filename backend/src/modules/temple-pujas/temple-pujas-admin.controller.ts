import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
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
import {
  adminBookingsQuerySchema,
  createPujaSchema,
  createSlotSchema,
  idParamSchema,
  pujaSlotParamsSchema,
  reasonBodySchema,
  templePujaParamsSchema,
  updatePujaSchema,
  updateSlotSchema,
  type AdminBookingsQuery,
  type CreatePujaBody,
  type CreateSlotBody,
  type ReasonBody,
  type UpdatePujaBody,
  type UpdateSlotBody,
} from './dto/schemas.js';
import { TempleBookingRefundService } from './temple-booking-refund.service.js';
import { TempleBookingsAdminService } from './temple-bookings-admin.service.js';
import { TemplePujasAdminService } from './temple-pujas-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** `/admin/temples/:id/pujas` CRUD (`temples.manage`; admin / super_admin hold it implicitly). Every write is audited. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/temples/:id/pujas')
export class TemplePujasAdminController {
  constructor(private readonly admin: TemplePujasAdminService) {}

  @Get()
  @ApiOperation({ summary: "A temple's pujas (active and inactive)" })
  list(@Param('id', idPipe) id: string) {
    return this.admin.listPujas(id);
  }

  @Post()
  @ApiOperation({
    summary:
      'Offer a catalog puja at this temple (price, viewing modes, capacity). 409 TEMPLE_PUJA_EXISTS, 400 BAD_REFERENCE.',
  })
  @ZodBody(createPujaSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(createPujaSchema)) body: CreatePujaBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.createPuja(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Patch(':pujaId')
  @ApiOperation({ summary: 'Edit a temple puja' })
  @ZodBody(updatePujaSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param(new ZodValidationPipe(templePujaParamsSchema)) params: { id: string; pujaId: string },
    @Body(new ZodValidationPipe(updatePujaSchema)) body: UpdatePujaBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.updatePuja(actor, params.id, params.pujaId, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Delete(':pujaId')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiOperation({
    summary: 'Delete a puja that has no slots (409 TEMPLE_PUJA_IN_USE: deactivate it)',
  })
  async remove(
    @CurrentUser() actor: AuthUser,
    @Param(new ZodValidationPipe(templePujaParamsSchema)) params: { id: string; pujaId: string },
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.admin.deletePuja(actor, params.id, params.pujaId, audit.meta);
    audit.markCommitted();
  }
}

/** `/admin/temple-pujas/:pujaId/slots` CRUD (`temples.manage`), including the stream and recording links. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/temple-pujas/:pujaId/slots')
export class TemplePujaSlotsAdminController {
  constructor(private readonly admin: TemplePujasAdminService) {}

  @Get()
  @ApiOperation({ summary: "A puja's slots with seats taken and the normalised stream links" })
  list(@Param('pujaId', idPipe) pujaId: string) {
    return this.admin.listSlots(pujaId);
  }

  @Post()
  @ApiOperation({
    summary:
      'Create a slot. The stream link must be an unlisted YouTube or the configured LiveKit link (422 STREAM_URL_REJECTED); it is stored normalised.',
  })
  @ZodBody(createSlotSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Param('pujaId', idPipe) pujaId: string,
    @Body(new ZodValidationPipe(createSlotSchema)) body: CreateSlotBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.createSlot(actor, pujaId, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Patch(':slotId')
  @ApiOperation({
    summary: 'Edit a slot (409 SLOT_CAPACITY_BELOW_BOOKED, 422 STREAM_URL_REJECTED)',
  })
  @ZodBody(updateSlotSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param(new ZodValidationPipe(pujaSlotParamsSchema)) params: { pujaId: string; slotId: string },
    @Body(new ZodValidationPipe(updateSlotSchema)) body: UpdateSlotBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.updateSlot(actor, params.pujaId, params.slotId, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Delete(':slotId')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiOperation({
    summary:
      'Delete a slot that was never booked (cancelled if it only has dead bookings; 409 SLOT_HAS_BOOKINGS while seats are held or confirmed)',
  })
  async remove(
    @CurrentUser() actor: AuthUser,
    @Param(new ZodValidationPipe(pujaSlotParamsSchema)) params: { pujaId: string; slotId: string },
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.admin.deleteSlot(actor, params.pujaId, params.slotId, audit.meta);
    audit.markCommitted();
  }
}

/** The temple puja money trail (`temples.manage`): list, one, cancel an unpaid hold, refund (transfer reversed FIRST). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/temple-bookings')
export class AdminTempleBookingsController {
  constructor(
    private readonly admin: TempleBookingsAdminService,
    private readonly refunds: TempleBookingRefundService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Temple puja bookings (?temple=&status=&cursor=), newest first, with the transfer and refund trail',
  })
  list(@Query(new ZodValidationPipe(adminBookingsQuerySchema)) q: AdminBookingsQuery) {
    return this.admin.list(q);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One booking with its transfer and refund trail (never the stream link)',
  })
  get(@Param('id', idPipe) id: string) {
    return this.admin.get(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Idempotent()
  @ApiOperation({
    summary:
      'Cancel an UNPAID hold (the seat goes back). 409 BOOKING_NOT_CANCELLABLE otherwise: refund a confirmed booking.',
  })
  @ZodBody(reasonBodySchema)
  async cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(reasonBodySchema)) body: ReasonBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.refunds.cancel(actor, id, body.reason, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/refund')
  @HttpCode(200)
  @Idempotent()
  @ApiOperation({
    summary:
      'Refund the whole payment: the transfer to the temple is REVERSED first, and only then is the payment refunded; the seat is released. 502 TRANSFER_REVERSAL_FAILED (no refund issued), 409 BOOKING_NOT_REFUNDABLE.',
  })
  @ZodBody(reasonBodySchema)
  async refund(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(reasonBodySchema)) body: ReasonBody,
    @Audit() audit: AuditRecorder,
  ) {
    // The refund writes its own audit rows (reversal, completion or failure) in the same transactions as the changes.
    const r = await this.refunds.refund(actor, id, body.reason, audit.meta);
    audit.markCommitted();
    return r;
  }
}

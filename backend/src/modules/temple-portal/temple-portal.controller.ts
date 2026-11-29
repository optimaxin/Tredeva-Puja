import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import { Roles } from '../auth/decorators.js';
import { PasswordChangedGuard } from '../auth/password-change.guard.js';
import {
  bookingsExportQuerySchema,
  bookingsListQuerySchema,
  chadawaExportQuerySchema,
  chadawaListQuerySchema,
  createRequestSchema,
  createSlotSchema,
  idParamSchema,
  overviewQuerySchema,
  patchOfferingSchema,
  patchPujaSchema,
  patchSlotSchema,
  rangeQuerySchema,
  requestsQuerySchema,
  slotsQuerySchema,
  timeseriesQuerySchema,
  type BookingsExportQuery,
  type BookingsListQuery,
  type ChadawaExportQuery,
  type ChadawaListQuery,
  type CreateRequestBody,
  type CreateSlotBody,
  type OverviewQuery,
  type PatchOfferingBody,
  type PatchPujaBody,
  type PatchSlotBody,
  type RangeQuery,
  type RequestsQuery,
  type SlotsQuery,
  type TimeseriesQuery,
} from './dto/schemas.js';
import { TemplePortalDecisionsService } from './temple-portal-decisions.service.js';
import { TemplePortalExportService, type ExportFile } from './temple-portal-export.service.js';
import { TemplePortalReadService } from './temple-portal-read.service.js';
import { TemplePortalRequestsService } from './temple-portal-requests.service.js';
import { TemplePortalStatsService } from './temple-portal-stats.service.js';
import {
  CurrentScope,
  MinPortalRole,
  PortalWrite,
  TempleScopeGuard,
  type TempleScope,
} from './temple-scope.guard.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const csv = (res: Response, file: ExportFile): StreamableFile => {
  // Devotee names and money: never cached by a shared cache or the browser.
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(file.stream, {
    type: 'text/csv; charset=utf-8',
    disposition: `attachment; filename="${file.filename}"`,
  });
};

/**
 * `/temple/*`: the temple portal. Every route needs a signed-in `temple_admin` who has replaced the temporary password and
 * has an ACTIVE membership; the temple comes ONLY from that membership (`TempleScopeGuard`), never from the URL, query or
 * body. Read = viewer and up, write / export / receipt = manager and up (a suspended temple is read-only, 409
 * TEMPLE_SUSPENDED). Responses are `no-store`. A row of another temple answers 404 exactly like a missing one.
 */
@ApiTags('temple-portal')
@ApiBearerAuth()
@Roles('temple_admin')
@UseGuards(PasswordChangedGuard, TempleScopeGuard)
@UseInterceptors(NoStoreInterceptor)
@Controller('temple')
export class TemplePortalController {
  constructor(
    private readonly read: TemplePortalReadService,
    private readonly stats: TemplePortalStatsService,
    private readonly decisions: TemplePortalDecisionsService,
    private readonly requests: TemplePortalRequestsService,
    private readonly exports: TemplePortalExportService,
  ) {}

  // ------------------------------------------------------------------------------------------ identity
  @Get('me')
  @ApiOperation({ summary: 'The signed-in portal user and their temple' })
  me(@CurrentScope() scope: TempleScope) {
    return this.read.me(scope);
  }

  // ------------------------------------------------------------------------------------------ stats
  @Get('stats/overview')
  @ApiOperation({
    summary:
      'Chadawa, temple puja and upcoming-slot figures over an inclusive IST range (default last 30 days, max 366); compare=true adds the previous period of the same length',
  })
  overview(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(overviewQuerySchema)) q: OverviewQuery,
  ) {
    return this.stats.overview(scope, q);
  }

  @Get('stats/timeseries')
  @ApiOperation({ summary: 'A zero-filled IST time series (day, week or month buckets)' })
  timeseries(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(timeseriesQuerySchema)) q: TimeseriesQuery,
  ) {
    return this.stats.timeseries(scope, q);
  }

  @Get('stats/offerings')
  @ApiOperation({ summary: 'Per chadawa offering: count, amount, share, average' })
  statsOfferings(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(rangeQuerySchema)) q: RangeQuery,
  ) {
    return this.stats.offerings(scope, q);
  }

  @Get('stats/pujas')
  @ApiOperation({ summary: 'Per temple puja: bookings, gross, seats sold / offered, fill rate' })
  statsPujas(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(rangeQuerySchema)) q: RangeQuery,
  ) {
    return this.stats.pujas(scope, q);
  }

  // ------------------------------------------------------------------------------------------ lists
  @Get('chadawa/transactions')
  @ApiOperation({
    summary: 'Paid and refunded offerings of this temple, newest first (cursor pagination)',
  })
  chadawa(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(chadawaListQuerySchema)) q: ChadawaListQuery,
  ) {
    return this.read.listChadawa(scope, q);
  }

  @Get('chadawa/transactions/:id')
  @ApiOperation({ summary: "One offering (404 CHADAWA_NOT_FOUND for another temple's)" })
  chadawaOne(@CurrentScope() scope: TempleScope, @Param('id', idPipe) id: string) {
    return this.read.getChadawa(scope, id);
  }

  @Get('chadawa/receipts/:transactionId')
  @MinPortalRole('manager')
  @ApiOperation({ summary: 'The offering receipt PDF (manager and owner; this temple only)' })
  async receipt(
    @CurrentScope() scope: TempleScope,
    @Param('transactionId', idPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, filename } = await this.read.receipt(scope, id);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      length: pdf.length,
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get('bookings')
  @ApiOperation({
    summary: 'Temple puja bookings with a captured payment, newest first (cursor pagination)',
  })
  bookings(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(bookingsListQuerySchema)) q: BookingsListQuery,
  ) {
    return this.read.listBookings(scope, q);
  }

  @Get('pujas')
  @ApiOperation({ summary: "This temple's pujas with upcoming slot counts and pending requests" })
  pujas(@CurrentScope() scope: TempleScope) {
    return this.read.listPujas(scope);
  }

  @Get('offerings')
  @ApiOperation({
    summary: "This temple's chadawa offerings (active and paused) with pending requests",
  })
  offerings(@CurrentScope() scope: TempleScope) {
    return this.read.listOfferings(scope);
  }

  @Get('slots')
  @ApiOperation({ summary: 'Slots starting in an IST range (default: the next 60 days)' })
  slots(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(slotsQuerySchema)) q: SlotsQuery,
  ) {
    return this.read.listSlots(scope, q);
  }

  @Get('slots/:id/roster')
  @ApiOperation({ summary: 'Confirmed attendees of a slot: names for the puja, nothing else' })
  roster(@CurrentScope() scope: TempleScope, @Param('id', idPipe) id: string) {
    return this.read.roster(scope, id);
  }

  @Get('settlements')
  @ApiOperation({ summary: 'Settlement statement for an IST range (at most 92 days)' })
  settlements(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(rangeQuerySchema)) q: RangeQuery,
  ) {
    return this.read.settlementStatement(scope, q);
  }

  // ------------------------------------------------------------------------------------------ exports
  @Get('export/chadawa')
  @MinPortalRole('manager')
  @ApiOperation({ summary: 'CSV of the offerings (413 EXPORT_TOO_LARGE above 50,000 rows)' })
  async exportChadawa(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(chadawaExportQuerySchema)) q: ChadawaExportQuery,
    @Audit() audit: AuditRecorder,
    @Res({ passthrough: true }) res: Response,
  ) {
    return csv(res, await this.exports.chadawa(scope, q, audit.meta));
  }

  @Get('export/bookings')
  @MinPortalRole('manager')
  @ApiOperation({ summary: 'CSV of the temple puja bookings' })
  async exportBookings(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(bookingsExportQuerySchema)) q: BookingsExportQuery,
    @Audit() audit: AuditRecorder,
    @Res({ passthrough: true }) res: Response,
  ) {
    return csv(res, await this.exports.bookings(scope, q, audit.meta));
  }

  @Get('export/settlements')
  @MinPortalRole('manager')
  @ApiOperation({ summary: 'CSV of the settlement lines (at most 92 days)' })
  async exportSettlements(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(rangeQuerySchema)) q: RangeQuery,
    @Audit() audit: AuditRecorder,
    @Res({ passthrough: true }) res: Response,
  ) {
    return csv(res, await this.exports.settlements(scope, q, audit.meta));
  }

  @Get('export/roster/:slotId')
  @MinPortalRole('manager')
  @ApiOperation({ summary: 'CSV of the confirmed attendees of a slot' })
  async exportRoster(
    @CurrentScope() scope: TempleScope,
    @Param('slotId', idPipe) slotId: string,
    @Audit() audit: AuditRecorder,
    @Res({ passthrough: true }) res: Response,
  ) {
    return csv(res, await this.exports.roster(scope, slotId, audit.meta));
  }

  // ------------------------------------------------------------------------------------------ direct decisions
  @Patch('offerings/:id')
  @MinPortalRole('manager')
  @PortalWrite()
  @ApiOperation({ summary: 'Pause / resume an offering and edit its display text (audited)' })
  @ZodBody(patchOfferingSchema)
  patchOffering(
    @CurrentScope() scope: TempleScope,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(patchOfferingSchema)) body: PatchOfferingBody,
    @Audit() audit: AuditRecorder,
  ) {
    return this.decisions.patchOffering(scope, id, body, audit.meta);
  }

  @Patch('pujas/:id')
  @MinPortalRole('manager')
  @PortalWrite()
  @ApiOperation({
    summary: 'Pause / resume a temple puja (stops new bookings, never touches existing ones)',
  })
  @ZodBody(patchPujaSchema)
  patchPuja(
    @CurrentScope() scope: TempleScope,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(patchPujaSchema)) body: PatchPujaBody,
    @Audit() audit: AuditRecorder,
  ) {
    return this.decisions.patchPuja(scope, id, body, audit.meta);
  }

  @Post('pujas/:id/slots')
  @MinPortalRole('manager')
  @PortalWrite()
  @ApiOperation({
    summary:
      'Create a future slot of a temple puja (409 SLOT_OVERLAP with another open slot; capacity at most the puja capacity)',
  })
  @ZodBody(createSlotSchema)
  createSlot(
    @CurrentScope() scope: TempleScope,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(createSlotSchema)) body: CreateSlotBody,
    @Audit() audit: AuditRecorder,
  ) {
    return this.decisions.createSlot(scope, id, body, audit.meta);
  }

  @Patch('slots/:id')
  @MinPortalRole('manager')
  @PortalWrite()
  @ApiOperation({
    summary:
      'Change capacity (never below the seats taken), close / reopen a future slot, set or clear the stream and recording links (422 STREAM_URL_REJECTED; 409 SLOT_NOT_EDITABLE)',
  })
  @ZodBody(patchSlotSchema)
  patchSlot(
    @CurrentScope() scope: TempleScope,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(patchSlotSchema)) body: PatchSlotBody,
    @Audit() audit: AuditRecorder,
  ) {
    return this.decisions.patchSlot(scope, id, body, audit.meta);
  }

  // ------------------------------------------------------------------------------------------ requests
  @Post('requests')
  @MinPortalRole('manager')
  @PortalWrite()
  @ApiOperation({
    summary:
      'File a request an admin must approve (offering / puja / price / slot cancel / profile). 409 TEMPLE_REQUEST_LIMIT (20 pending) / TEMPLE_REQUEST_DUPLICATE',
  })
  @ZodBody(createRequestSchema)
  createRequest(
    @CurrentScope() scope: TempleScope,
    @Body(new ZodValidationPipe(createRequestSchema)) body: CreateRequestBody,
    @Audit() audit: AuditRecorder,
  ) {
    return this.requests.create(scope, body, audit.meta);
  }

  @Get('requests')
  @MinPortalRole('manager')
  @ApiOperation({ summary: "This temple's requests, newest first (?status=)" })
  listRequests(
    @CurrentScope() scope: TempleScope,
    @Query(new ZodValidationPipe(requestsQuerySchema)) q: RequestsQuery,
  ) {
    return this.requests.list(scope, q);
  }

  @Get('requests/:id')
  @MinPortalRole('manager')
  @ApiOperation({ summary: 'One request of this temple' })
  getRequest(@CurrentScope() scope: TempleScope, @Param('id', idPipe) id: string) {
    return this.requests.get(scope, id);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  @MinPortalRole('manager')
  @PortalWrite()
  @ApiOperation({
    summary:
      'Withdraw a pending request (a manager their own, an owner any). 409 TEMPLE_REQUEST_NOT_PENDING',
  })
  withdraw(
    @CurrentScope() scope: TempleScope,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    return this.requests.withdraw(scope, id, audit.meta);
  }
}

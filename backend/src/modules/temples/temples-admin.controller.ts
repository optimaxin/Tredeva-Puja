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
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import {
  activateSchema,
  adminTempleQuerySchema,
  createLinkedAccountSchema,
  createTempleSchema,
  documentQuerySchema,
  idParamSchema,
  putBankSchema,
  putVideoSchema,
  suspendSchema,
  updateTempleSchema,
  verifyBankSchema,
  type AdminTempleQueryInput,
  type CreateLinkedAccountBody,
  type CreateTempleBody,
  type DocumentQuery,
  type PutBankBody,
  type PutVideoBody,
  type SuspendBody,
  type UpdateTempleBody,
} from './dto/schemas.js';
import { TempleLinkedAccountService } from './temple-linked-account.service.js';
import { TempleOnboardingService } from './temple-onboarding.service.js';
import { TemplesAdminService } from './temples-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/**
 * Admin temples and their onboarding (`temples.manage`; admin / super_admin hold it implicitly). Every write commits its
 * audit row in the same transaction as the change (the handlers then call `markCommitted`). The bank account number is
 * accepted by `PUT :id/bank` and is never returned by any route.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('temples.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/temples')
export class TemplesAdminController {
  constructor(
    private readonly temples: TemplesAdminService,
    private readonly onboarding: TempleOnboardingService,
    private readonly linked: TempleLinkedAccountService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Temples (?status=&q=&cursor=), by name' })
  list(@Query(new ZodValidationPipe(adminTempleQuerySchema)) q: AdminTempleQueryInput) {
    return this.temples.list(q);
  }

  @Post()
  @ApiOperation({ summary: 'Create a temple (draft). 409 TEMPLE_SLUG_TAKEN.' })
  @ZodBody(createTempleSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createTempleSchema)) body: CreateTempleBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.temples.create(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get(':id')
  @ApiOperation({ summary: 'A temple with its onboarding steps and linked account state' })
  get(@Param('id', idPipe) id: string) {
    return this.temples.get(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a temple (commission, content, location ...)' })
  @ZodBody(updateTempleSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateTempleSchema)) body: UpdateTempleBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.temples.update(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/documents')
  @ApiOperation({
    summary:
      'Upload the trust document: the FILE is the request body (PDF/JPEG/PNG/WebP, max 5 MB, Content-Type = the file type), ?kind=&registrationNo=. Stored privately.',
  })
  async uploadDocument(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Query(new ZodValidationPipe(documentQuerySchema)) query: DocumentQuery,
    @Req() req: Request,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.onboarding.uploadDocument(
      actor,
      id,
      query,
      req.body as unknown,
      audit.meta,
    );
    audit.markCommitted();
    return r;
  }

  @Get(':id/document-url')
  @ApiOperation({ summary: 'A 5 minute signed URL for the trust document (the view is audited)' })
  documentUrl(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    return this.onboarding.documentUrl(actor, id, audit.meta);
  }

  @Put(':id/bank')
  @ApiOperation({
    summary:
      'Save the settlement bank account (encrypted; only last4 + IFSC + holder come back). Resets the verification.',
  })
  @ZodBody(putBankSchema)
  async putBank(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(putBankSchema)) body: PutBankBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.onboarding.putBank(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/bank/verify')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Attest that the bank account holder matches the trust name (who and when are recorded)',
  })
  @ZodBody(verifyBankSchema)
  async verifyBank(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(verifyBankSchema)) _body: unknown,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.onboarding.verifyBank(actor, id, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Put(':id/video-verification')
  @ApiOperation({ summary: 'Record the video verification (notes; who and when are recorded)' })
  @ZodBody(putVideoSchema)
  async putVideo(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(putVideoSchema)) body: PutVideoBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.onboarding.putVideo(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get(':id/linked-account')
  @ApiOperation({
    summary: 'The Razorpay Route linked account state (`not_started` when there is none)',
  })
  linkedAccount(@Param('id', idPipe) id: string) {
    return this.linked.get(id);
  }

  @Post(':id/linked-account')
  @ApiOperation({
    summary:
      'Create the Route linked account (needs the trust document and a verified bank). Calling it again RESUMES a half-done creation. 409 TEMPLE_NOT_READY, 502 LINKED_ACCOUNT_ERROR.',
  })
  @ZodBody(createLinkedAccountSchema)
  async createLinkedAccount(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(createLinkedAccountSchema)) body: CreateLinkedAccountBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.linked.create(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/linked-account/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Re-read the linked account from the provider and mirror its status' })
  async refreshLinkedAccount(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.linked.refresh(actor, id, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/activate')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Set the temple active (needs registration no., trust document, verified bank, video verification and an activated linked account). 409 TEMPLE_NOT_READY lists the missing steps.',
  })
  @ZodBody(activateSchema)
  async activate(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(activateSchema)) _body: unknown,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.temples.activate(actor, id, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suspend a temple (it stops being bookable immediately)' })
  @ZodBody(suspendSchema)
  async suspend(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(suspendSchema)) body: SuspendBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.temples.suspend(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }
}

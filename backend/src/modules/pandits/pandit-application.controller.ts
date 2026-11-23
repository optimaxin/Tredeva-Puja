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
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { DocumentKind } from '../../db/schema/pandit-enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import {
  bankSummarySchema,
  documentKindParamSchema,
  documentSummarySchema,
  idParamSchema,
  panditApplicationSchema,
  patchApplicationSchema,
  replaceDocumentQuerySchema,
  saveBankSchema,
  type BankSummary,
  type DocumentSummary,
  type PanditApplication,
  type PatchApplicationInput,
  type SaveBankInput,
} from './dto/schemas.js';
import { unsupportedFileType } from './errors.js';
import { hiringRequired } from '../hiring/errors.js';
import { ALLOWED_MIME_TYPES } from './files.js';
import { PanditApplicationService } from './pandit-application.service.js';
import { PanditVerificationService } from './pandit-verification.service.js';
import { PanditViewService } from './view.service.js';

const kindPipe = new ZodValidationPipe(documentKindParamSchema);
const idPipe = new ZodValidationPipe(idParamSchema);

@ApiTags('pandit')
@ApiBearerAuth()
// Pandits are vetted by the hiring process, so no phone-OTP gate here (that gate is for booking).
// An admin-issued temporary password must be replaced before anything else works.
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/application')
export class PanditApplicationController {
  constructor(
    private readonly application: PanditApplicationService,
    private readonly verification: PanditVerificationService,
    private readonly view: PanditViewService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'My pandit application (404 APPLICATION_NOT_FOUND before it is started)',
  })
  @ZodOk(panditApplicationSchema)
  get(@CurrentUser() user: AuthUser): Promise<PanditApplication> {
    return this.application.get(user.id);
  }

  @Post()
  @ApiOperation({
    summary: 'Retired: pandit accounts are created from a hiring application (403 HIRING_REQUIRED)',
    description:
      'Self-service profile creation was replaced by the public hiring form (POST /hiring/applications). After an admin creates the account the profile already exists: use GET.',
  })
  @ApiForbiddenResponse({ description: '403 HIRING_REQUIRED' })
  start(): never {
    throw hiringRequired();
  }

  @Patch()
  @ApiOperation({
    summary:
      'Save application fields. Only while pending; after approval only bio, languages and the service area.',
    description:
      'panNumber is stored encrypted (only the last 4 are returned); aadhaarNumber is hashed and never stored or returned.',
  })
  @ZodBody(patchApplicationSchema)
  @ZodOk(panditApplicationSchema)
  patch(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(patchApplicationSchema)) body: PatchApplicationInput,
  ): Promise<PanditApplication> {
    return this.application.patch(user.id, body);
  }

  @Put('documents/:kind')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Upload a KYC document (raw file body, max 5 MB, JPEG/PNG/WebP/PDF)',
    description:
      'Send the file bytes as the request body with a matching Content-Type. photo/aadhaar/pan keep one current file (a new upload replaces it); education/experience/other allow 5 each (?replace=<documentId> swaps one).',
  })
  @ApiConsumes(...ALLOWED_MIME_TYPES)
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ZodCreated(documentSummarySchema)
  async upload(
    @CurrentUser() user: AuthUser,
    @Param('kind', kindPipe) kind: DocumentKind,
    @Query(new ZodValidationPipe(replaceDocumentQuerySchema)) query: { replace?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DocumentSummary> {
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body)) throw unsupportedFileType();
    const doc = await this.application.saveDocument(
      user.id,
      kind,
      body,
      req.headers['content-type'] ?? '',
      query.replace,
    );
    res.status(201);
    return doc;
  }

  @Delete('documents/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete one of my documents (only while the application is pending)' })
  @ApiNoContentResponse()
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string): Promise<void> {
    return this.application.removeDocument(user.id, id);
  }

  @Put('bank')
  @ApiOperation({
    summary: 'Save my bank account (only while pending). Status starts as unverified.',
  })
  @ZodBody(saveBankSchema)
  @ZodOk(bankSummarySchema)
  saveBank(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(saveBankSchema)) body: SaveBankInput,
  ): Promise<BankSummary> {
    return this.application.saveBank(user.id, body);
  }

  @Post('submit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Submit the application for review (pending -> documents_submitted)',
    description: '409 APPLICATION_INCOMPLETE lists what is missing in details.missing.',
  })
  @ZodOk(panditApplicationSchema)
  async submit(@CurrentUser() user: AuthUser): Promise<PanditApplication> {
    const record = await this.verification.submit(user.id);
    return this.view.application(record);
  }
}

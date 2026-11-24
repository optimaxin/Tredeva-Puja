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
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiHeader,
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
import { Public } from '../auth/decorators.js';
import { documentSummarySchema, type DocumentSummary } from '../pandits/dto/schemas.js';
import { unsupportedFileType } from '../pandits/errors.js';
import { ALLOWED_MIME_TYPES } from '../pandits/files.js';
import {
  createDraftSchema,
  documentKindParamSchema,
  draftCreatedSchema,
  hiringApplicationSchema,
  idParamSchema,
  patchHiringSchema,
  publicStatusSchema,
  replaceDocumentQuerySchema,
  statusQuerySchema,
  type CreateDraftInput,
  type HiringApplicationView,
  type PatchHiringInput,
  type StatusQuery,
} from './dto/schemas.js';
import { HiringApplicantService } from './hiring-applicant.service.js';
import {
  CurrentHiringApplication,
  HiringTokenGuard,
  readHiringToken,
} from './hiring-token.guard.js';
import type { HiringRecord } from './repositories/records.js';

const HOUR = 3_600_000;
const kindPipe = new ZodValidationPipe(documentKindParamSchema);
const idPipe = new ZodValidationPipe(idParamSchema);

const TOKEN_HEADER_DOC = ApiHeader({
  name: 'X-Hiring-Token',
  required: false,
  description:
    'The access token returned when the draft was created (or send it as a Bearer token)',
});

/**
 * The public hiring form: NO login. The applicant is identified by the random access token returned
 * when the draft is created (only its sha256 is stored). Every route is rate limited per IP.
 */
@ApiTags('hiring')
@Public()
@UseInterceptors(NoStoreInterceptor)
@Controller('hiring')
export class HiringPublicController {
  constructor(private readonly applicants: HiringApplicantService) {}

  @Post('applications')
  @Throttle({ default: { limit: 5, ttl: HOUR } })
  @ApiOperation({
    summary: 'Start a hiring application (no login). Returns the access token ONCE.',
    description:
      'Keep the accessToken: it resumes the application, uploads documents, submits it and checks its status. 400 CAPTCHA_FAILED when Turnstile is enabled and the check failed.',
  })
  @ZodBody(createDraftSchema)
  @ZodCreated(draftCreatedSchema)
  createDraft(
    @Body(new ZodValidationPipe(createDraftSchema)) body: CreateDraftInput,
    @Req() req: Request,
  ) {
    return this.applicants.createDraft(body, req.ip ?? null);
  }

  @Get('applications/me')
  @UseGuards(HiringTokenGuard)
  @Throttle({ default: { limit: 120, ttl: HOUR } })
  @TOKEN_HEADER_DOC
  @ApiOperation({ summary: 'My application (with the checklist of what is still missing)' })
  @ZodOk(hiringApplicationSchema)
  get(@CurrentHiringApplication() record: HiringRecord): Promise<HiringApplicationView> {
    return this.applicants.get(record);
  }

  @Patch('applications/me')
  @UseGuards(HiringTokenGuard)
  @Throttle({ default: { limit: 120, ttl: HOUR } })
  @TOKEN_HEADER_DOC
  @ApiOperation({
    summary: 'Save application fields (only in draft or changes_requested)',
    description:
      'panNumber is stored encrypted (only the last 4 are returned); aadhaarNumber is hashed and never stored or returned. consent: true records the DPDP consent with a timestamp and your IP. 409 DUPLICATE_APPLICATION when the PAN/Aadhaar belongs to another open application.',
  })
  @ZodBody(patchHiringSchema)
  @ZodOk(hiringApplicationSchema)
  patch(
    @CurrentHiringApplication() record: HiringRecord,
    @Body(new ZodValidationPipe(patchHiringSchema)) body: PatchHiringInput,
    @Req() req: Request,
  ): Promise<HiringApplicationView> {
    return this.applicants.patch(record, body, req.ip ?? null);
  }

  @Put('applications/me/documents/:kind')
  @UseGuards(HiringTokenGuard)
  @Throttle({ default: { limit: 40, ttl: HOUR } })
  @TOKEN_HEADER_DOC
  @ApiOperation({
    summary: 'Upload a KYC document (raw file body, max 5 MB, JPEG/PNG/WebP/PDF)',
    description:
      'Send the file bytes as the request body with a matching Content-Type. photo/aadhaar/pan keep one current file (a new upload replaces it); education/experience/other allow 5 each (?replace=<documentId> swaps one).',
  })
  @ApiConsumes(...ALLOWED_MIME_TYPES)
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ZodCreated(documentSummarySchema)
  async upload(
    @CurrentHiringApplication() record: HiringRecord,
    @Param('kind', kindPipe) kind: DocumentKind,
    @Query(new ZodValidationPipe(replaceDocumentQuerySchema)) query: { replace?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DocumentSummary> {
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body)) throw unsupportedFileType();
    const doc = await this.applicants.saveDocument(
      record,
      kind,
      body,
      req.headers['content-type'] ?? '',
      query.replace,
    );
    res.status(201);
    return doc;
  }

  @Delete('applications/me/documents/:id')
  @UseGuards(HiringTokenGuard)
  @Throttle({ default: { limit: 40, ttl: HOUR } })
  @HttpCode(204)
  @TOKEN_HEADER_DOC
  @ApiOperation({ summary: 'Delete one of my documents (only in draft or changes_requested)' })
  @ApiNoContentResponse()
  remove(
    @CurrentHiringApplication() record: HiringRecord,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    return this.applicants.removeDocument(record, id);
  }

  @Post('applications/me/submit')
  @UseGuards(HiringTokenGuard)
  @Throttle({ default: { limit: 10, ttl: HOUR } })
  @HttpCode(200)
  @TOKEN_HEADER_DOC
  @ApiOperation({
    summary: 'Submit the application for review',
    description: '409 APPLICATION_INCOMPLETE lists what is missing in details.missing.',
  })
  @ZodOk(hiringApplicationSchema)
  submit(@CurrentHiringApplication() record: HiringRecord): Promise<HiringApplicationView> {
    return this.applicants.submit(record);
  }

  @Get('status')
  @Throttle({ default: { limit: 60, ttl: HOUR } })
  @ApiOperation({
    summary: 'Check an application by reference code + access token',
    description:
      'The token may be sent as the X-Hiring-Token header (preferred: URLs end up in logs) or the `token` query parameter (redacted from the API logs). Any mismatch is the same 404 APPLICATION_NOT_FOUND.',
  })
  @TOKEN_HEADER_DOC
  @ZodOk(publicStatusSchema)
  status(@Query(new ZodValidationPipe(statusQuerySchema)) query: StatusQuery, @Req() req: Request) {
    return this.applicants.publicStatus(query.reference, readHiringToken(req) ?? query.token);
  }
}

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
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { IMAGE_MIME_TYPES } from '../catalog/constants.js';
import {
  adminListQuerySchema,
  adminMarkersSchema,
  adminVideoDetailSchema,
  adminVideoListSchema,
  createVideoSchema,
  idParamSchema,
  linkStreamBodySchema,
  markersBodySchema,
  posterResultSchema,
  previewSchema,
  updateVideoSchema,
  uploadUrlBodySchema,
  uploadUrlResultSchema,
  type AdminListQueryInput,
  type CreateVideoInput,
  type LinkStreamBody,
  type MarkersBody,
  type UpdateVideoInput,
  type UploadUrlBody,
} from './dto/schemas.js';
import { LibraryAdminService } from './library-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/**
 * Admin library routes. Need `library.manage` (admin / super_admin hold it implicitly; staff need it ticked). Every write
 * commits its audit row in the same transaction as the change (markCommitted) and answers `Cache-Control: no-store`.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('library.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/library/videos')
export class LibraryAdminController {
  constructor(private readonly library: LibraryAdminService) {}

  @Get()
  @ApiOperation({
    summary: 'Videos of any status with their latest transcode state, keyset by slug',
  })
  @ZodOk(adminVideoListSchema)
  list(@Query(new ZodValidationPipe(adminListQuerySchema)) q: AdminListQueryInput) {
    return this.library.list(q);
  }

  @Post()
  @ApiOperation({ summary: 'Create a draft (metadata only). 409 SLUG_TAKEN, 400 BAD_REFERENCE.' })
  @ZodBody(createVideoSchema)
  @ZodCreated(adminVideoDetailSchema)
  async create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createVideoSchema)) body: CreateVideoInput,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.create(actor, body, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Put(':id/stream')
  @ApiOperation({
    summary:
      'Link (or, with null, unlink) a Cloudflare Stream video uid. Linking locks the Stream video to signed URLs and our domains first. 503 STREAM_NOT_CONFIGURED, 502 STREAM_LOCK_FAILED, 409 STREAM_UID_TAKEN.',
  })
  @ZodBody(linkStreamBodySchema)
  @ZodOk(adminVideoDetailSchema)
  async linkStream(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(linkStreamBodySchema)) body: LinkStreamBody,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.linkStream(actor, id, body.streamUid, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Get(':id')
  @ApiOperation({ summary: 'One video with its markers and transcode state' })
  @ZodOk(adminVideoDetailSchema)
  get(@Param('id', idPipe) id: string) {
    return this.library.get(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit metadata. A published video keeps its slug and its required fields.',
  })
  @ZodBody(updateVideoSchema)
  @ZodOk(adminVideoDetailSchema)
  async update(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateVideoSchema)) body: UpdateVideoInput,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.update(actor, id, body, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete an unpublished video and its stored objects. 409 VIDEO_PUBLISHED.',
  })
  @ApiNoContentResponse()
  async remove(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.library.remove(actor, id, audit.meta);
    audit.markCommitted();
  }

  @Post(':id/upload-url')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'A presigned PUT (1 h) for the source video; the browser uploads straight to R2. 413 UPLOAD_TOO_LARGE, 415 UPLOAD_TYPE_UNSUPPORTED, 503 LIBRARY_NOT_CONFIGURED.',
  })
  @ZodBody(uploadUrlBodySchema)
  @ZodOk(uploadUrlResultSchema)
  async uploadUrl(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(uploadUrlBodySchema)) body: UploadUrlBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.library.uploadUrl(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Post(':id/confirm-upload')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Check the uploaded object exists (HEAD) and queue the transcode. 409 UPLOAD_NOT_FOUND.',
  })
  @ZodOk(adminVideoDetailSchema)
  async confirmUpload(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.confirmUpload(actor, id, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Post(':id/retry-transcode')
  @HttpCode(200)
  @ApiOperation({ summary: 'Queue the transcode again (failed or ready, not published)' })
  @ZodOk(adminVideoDetailSchema)
  async retryTranscode(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.retryTranscode(actor, id, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Put(':id/markers')
  @ApiOperation({
    summary:
      'Replace the full marker set (mantra overlays and steps). 422 MARKERS_INVALID with details.problems[].',
  })
  @ZodBody(markersBodySchema)
  @ZodOk(adminMarkersSchema)
  async setMarkers(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(markersBodySchema)) body: MarkersBody,
    @Audit() audit: AuditRecorder,
  ) {
    const m = await this.library.setMarkers(actor, id, body, audit.meta);
    audit.markCommitted();
    return m;
  }

  @Post(':id/poster')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Upload the poster (raw body, JPEG/PNG/WebP, max 2 MB, Content-Type must match the bytes)',
  })
  @ApiConsumes(...IMAGE_MIME_TYPES)
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ZodOk(posterResultSchema)
  async setPoster(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Req() req: Request,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.library.setPoster(
      actor,
      id,
      req.body as unknown,
      req.headers['content-type'] ?? '',
      audit.meta,
    );
    audit.markCommitted();
    return r;
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish. 409 PUBLISH_REQUIREMENTS_UNMET with details.missing[].' })
  @ZodOk(adminVideoDetailSchema)
  async publish(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.publish(actor, id, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Post(':id/unpublish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a published video back to ready' })
  @ZodOk(adminVideoDetailSchema)
  async unpublish(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const v = await this.library.unpublish(actor, id, audit.meta);
    audit.markCommitted();
    return v;
  }

  @Post(':id/preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'A 1 h signed master URL to watch a ready or published video before it goes live (not in the contract list; needed to "preview")',
  })
  @ZodOk(previewSchema)
  preview(@Param('id', idPipe) id: string) {
    return this.library.preview(id);
  }
}

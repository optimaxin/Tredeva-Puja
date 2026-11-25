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
import { CatalogAdminService } from './catalog-admin.service.js';
import { IMAGE_MIME_TYPES, type ImageKind, type TaxonomyKind } from './constants.js';
import {
  adminFestivalListSchema,
  adminFestivalSchema,
  adminPujaListQuerySchema,
  adminPujaListSchema,
  adminPujaSchema,
  adminTaxonomyListSchema,
  adminTaxonomySchema,
  aliasesBodySchema,
  createFestivalSchema,
  createPujaSchema,
  createTaxonomySchema,
  idParamSchema,
  imageKindParamSchema,
  imageResultSchema,
  modesBodySchema,
  updateFestivalSchema,
  updatePujaSchema,
  updateTaxonomySchema,
  type AdminPujaListQueryInput,
  type AliasesBody,
  type CreateFestivalInput,
  type CreatePujaInput,
  type CreateTaxonomyInput,
  type ModesBody,
  type UpdateFestivalInput,
  type UpdatePujaInput,
  type UpdateTaxonomyInput,
} from './dto/schemas.js';

const idPipe = new ZodValidationPipe(idParamSchema);
const kindPipe = new ZodValidationPipe(imageKindParamSchema);

/**
 * Admin catalog routes. Need `catalog.manage` (admin / super_admin hold it implicitly). Every write commits
 * its audit row in the same transaction as the change (markCommitted) and answers `Cache-Control: no-store`.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('catalog.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/catalog')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogAdminService) {}

  // ------------------------------------------------------------------ pujas
  @Get('pujas')
  @ApiOperation({
    summary: 'Pujas of any status (filter by status / text), keyset pagination by slug',
  })
  @ZodOk(adminPujaListSchema)
  listPujas(@Query(new ZodValidationPipe(adminPujaListQuerySchema)) q: AdminPujaListQueryInput) {
    return this.catalog.listPujas(q);
  }

  @Post('pujas')
  @ApiOperation({ summary: 'Create a draft puja. 409 SLUG_TAKEN, 400 BAD_REFERENCE.' })
  @ZodBody(createPujaSchema)
  @ZodCreated(adminPujaSchema)
  async createPuja(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createPujaSchema)) body: CreatePujaInput,
    @Audit() audit: AuditRecorder,
  ) {
    const created = await this.catalog.createPuja(actor, body, audit.meta);
    audit.markCommitted();
    return created;
  }

  @Get('pujas/:id')
  @ApiOperation({ summary: 'One puja with modes, aliases and image' })
  @ZodOk(adminPujaSchema)
  getPuja(@Param('id', idPipe) id: string) {
    return this.catalog.getPuja(id);
  }

  @Patch('pujas/:id')
  @ApiOperation({
    summary: 'Edit fields. A changed slug of a published puja is kept as a redirect.',
  })
  @ZodBody(updatePujaSchema)
  @ZodOk(adminPujaSchema)
  async updatePuja(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updatePujaSchema)) body: UpdatePujaInput,
    @Audit() audit: AuditRecorder,
  ) {
    const updated = await this.catalog.updatePuja(actor, id, body, audit.meta);
    audit.markCommitted();
    return updated;
  }

  @Post('pujas/:id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish. 409 PUBLISH_REQUIREMENTS_UNMET with details.missing[].' })
  @ZodOk(adminPujaSchema)
  async publish(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const p = await this.catalog.publish(actor, id, audit.meta);
    audit.markCommitted();
    return p;
  }

  @Post('pujas/:id/unpublish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a published puja back to draft' })
  @ZodOk(adminPujaSchema)
  async unpublish(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const p = await this.catalog.unpublish(actor, id, audit.meta);
    audit.markCommitted();
    return p;
  }

  @Post('pujas/:id/archive')
  @HttpCode(200)
  @ApiOperation({ summary: 'Archive (hidden everywhere, kept for old bookings)' })
  @ZodOk(adminPujaSchema)
  async archive(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ) {
    const p = await this.catalog.archive(actor, id, audit.meta);
    audit.markCommitted();
    return p;
  }

  @Put('pujas/:id/modes')
  @ApiOperation({
    summary: 'Replace the modes (offline / online) with duration and base price in paise',
  })
  @ZodBody(modesBodySchema)
  @ZodOk(adminPujaSchema)
  async setModes(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(modesBodySchema)) body: ModesBody,
    @Audit() audit: AuditRecorder,
  ) {
    const p = await this.catalog.setModes(actor, id, body, audit.meta);
    audit.markCommitted();
    return p;
  }

  @Put('pujas/:id/aliases')
  @ApiOperation({ summary: 'Replace the search aliases (transliterations, spellings)' })
  @ZodBody(aliasesBodySchema)
  @ZodOk(adminPujaSchema)
  async setAliases(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(aliasesBodySchema)) body: AliasesBody,
    @Audit() audit: AuditRecorder,
  ) {
    const p = await this.catalog.setAliases(actor, id, body, audit.meta);
    audit.markCommitted();
    return p;
  }

  // ------------------------------------------------------------------ festivals
  @Get('festivals')
  @ApiOperation({ summary: 'Every festival, published or not' })
  @ZodOk(adminFestivalListSchema)
  listFestivals() {
    return this.catalog.listFestivals();
  }

  @Post('festivals')
  @ApiOperation({ summary: 'Create a festival (ordered pujaIds link its pujas)' })
  @ZodBody(createFestivalSchema)
  @ZodCreated(adminFestivalSchema)
  async createFestival(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createFestivalSchema)) body: CreateFestivalInput,
    @Audit() audit: AuditRecorder,
  ) {
    const f = await this.catalog.createFestival(actor, body, audit.meta);
    audit.markCommitted();
    return f;
  }

  @Patch('festivals/:id')
  @ApiOperation({ summary: 'Edit a festival; `pujaIds` replaces the linked pujas' })
  @ZodBody(updateFestivalSchema)
  @ZodOk(adminFestivalSchema)
  async updateFestival(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateFestivalSchema)) body: UpdateFestivalInput,
    @Audit() audit: AuditRecorder,
  ) {
    const f = await this.catalog.updateFestival(actor, id, body, audit.meta);
    audit.markCommitted();
    return f;
  }

  @Delete('festivals/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a festival (its puja links go with it)' })
  @ApiNoContentResponse()
  async deleteFestival(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    await this.catalog.deleteFestival(actor, id, audit.meta);
    audit.markCommitted();
  }

  // ------------------------------------------------------------------ images
  @Put(':kind/:id/image')
  @ApiOperation({
    summary: 'Upload the image of a puja / category / deity / festival (raw body, max 2 MB)',
    description:
      'kind = pujas | categories | deities | festivals. Send the bytes with a matching image Content-Type (JPEG, PNG or WebP).',
  })
  @ApiConsumes(...IMAGE_MIME_TYPES)
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ZodOk(imageResultSchema)
  async setImage(
    @CurrentUser() actor: AuthUser,
    @Param('kind', kindPipe) kind: ImageKind,
    @Param('id', idPipe) id: string,
    @Req() req: Request,
    @Audit() audit: AuditRecorder,
  ) {
    const result = await this.catalog.setImage(
      kind,
      actor,
      id,
      req.body as unknown,
      req.headers['content-type'] ?? '',
      audit.meta,
    );
    audit.markCommitted();
    return result;
  }
}

/** Builds the categories / deities controller (identical CRUD, different table and path). */
function createTaxonomyController(path: string, kind: TaxonomyKind, className: string) {
  @ApiTags('admin')
  @ApiBearerAuth()
  @Roles('admin', 'super_admin', 'staff')
  @RequirePermissions('catalog.manage')
  @UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
  @Controller(path)
  class TaxonomyController {
    constructor(readonly catalog: CatalogAdminService) {}

    @Get()
    @ApiOperation({ summary: `Every ${kind} item including inactive ones` })
    @ZodOk(adminTaxonomyListSchema)
    list() {
      return this.catalog.listTaxonomy(kind);
    }

    @Post()
    @ApiOperation({ summary: 'Create. 409 SLUG_TAKEN.' })
    @ZodBody(createTaxonomySchema)
    @ZodCreated(adminTaxonomySchema)
    async create(
      @CurrentUser() actor: AuthUser,
      @Body(new ZodValidationPipe(createTaxonomySchema)) body: CreateTaxonomyInput,
      @Audit() audit: AuditRecorder,
    ) {
      const created = await this.catalog.createTaxonomy(kind, actor, body, audit.meta);
      audit.markCommitted();
      return created;
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Edit (`active: true` brings a deleted item back)' })
    @ZodBody(updateTaxonomySchema)
    @ZodOk(adminTaxonomySchema)
    async update(
      @CurrentUser() actor: AuthUser,
      @Param('id', idPipe) id: string,
      @Body(new ZodValidationPipe(updateTaxonomySchema)) body: UpdateTaxonomyInput,
      @Audit() audit: AuditRecorder,
    ) {
      const updated = await this.catalog.updateTaxonomy(kind, actor, id, body, audit.meta);
      audit.markCommitted();
      return updated;
    }

    @Delete(':id')
    @HttpCode(204)
    @ApiOperation({ summary: 'Soft delete. 409 IN_USE while any puja still references it.' })
    @ApiNoContentResponse()
    async remove(
      @CurrentUser() actor: AuthUser,
      @Param('id', idPipe) id: string,
      @Audit() audit: AuditRecorder,
    ): Promise<void> {
      await this.catalog.deleteTaxonomy(kind, actor, id, audit.meta);
      audit.markCommitted();
    }
  }
  Object.defineProperty(TaxonomyController, 'name', { value: className });
  return TaxonomyController;
}

export const AdminCategoriesController = createTaxonomyController(
  'admin/catalog/categories',
  'categories',
  'AdminCategoriesController',
);
export const AdminDeitiesController = createTaxonomyController(
  'admin/catalog/deities',
  'deities',
  'AdminDeitiesController',
);

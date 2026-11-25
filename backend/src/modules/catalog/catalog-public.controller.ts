import { Controller, Get, Param, Query, UseInterceptors } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { Public } from '../auth/decorators.js';
import { CatalogPublicService, type PujaDetail } from './catalog-public.service.js';
import {
  festivalListSchema,
  festivalSchema,
  pujaDetailSchema,
  pujaListQuerySchema,
  pujaListSchema,
  searchQuerySchema,
  searchResultSchema,
  slugListSchema,
  slugSchema,
  taxonomyListSchema,
  type PujaListQuery,
  type SearchQueryInput,
} from './dto/schemas.js';
import { PublicCacheInterceptor } from './public-cache.interceptor.js';

const slugPipe = new ZodValidationPipe(slugSchema);
const MINUTE = 60_000;

/**
 * The public catalog: NO login, only published content, `Cache-Control: public, s-maxage=300,
 * stale-while-revalidate=3600` on success so Cloudflare serves the browsing traffic.
 */
@ApiTags('catalog')
@Public()
@UseInterceptors(PublicCacheInterceptor)
@Controller()
export class CatalogPublicController {
  constructor(private readonly catalog: CatalogPublicService) {}

  @Get('catalog/categories')
  @ApiOperation({ summary: 'Active puja categories with the number of published pujas' })
  @ZodOk(taxonomyListSchema)
  categories() {
    return this.catalog.categories();
  }

  @Get('catalog/deities')
  @ApiOperation({ summary: 'Active deities with the number of published pujas' })
  @ZodOk(taxonomyListSchema)
  deities() {
    return this.catalog.deities();
  }

  @Get('catalog/festivals')
  @ApiOperation({ summary: 'Published festivals, upcoming first' })
  @ZodOk(festivalListSchema)
  festivals() {
    return this.catalog.festivals();
  }

  @Get('catalog/festivals/:slug')
  @ApiOperation({
    summary: 'A festival landing page with its published pujas. 404 FESTIVAL_NOT_FOUND.',
  })
  @ZodOk(festivalSchema)
  festival(@Param('slug', slugPipe) slug: string) {
    return this.catalog.festival(slug);
  }

  @Get('pujas')
  @ApiOperation({ summary: 'Published pujas (filter by category, deity, mode), keyset pagination' })
  @ZodOk(pujaListSchema)
  list(@Query(new ZodValidationPipe(pujaListQuerySchema)) query: PujaListQuery) {
    return this.catalog.list(query);
  }

  // Declared before `pujas/:slug`, which would otherwise swallow them.
  @Get('pujas/search')
  @Throttle({ default: { limit: 60, ttl: MINUTE } })
  @ApiOperation({
    summary: 'Typo-tolerant search / autocomplete over names and aliases (Hindi and English)',
  })
  @ZodOk(searchResultSchema)
  search(@Query(new ZodValidationPipe(searchQuerySchema)) query: SearchQueryInput) {
    return this.catalog.search(query);
  }

  @Get('pujas/slugs')
  @ApiOperation({ summary: 'Every published slug with its last update, for the sitemap' })
  @ZodOk(slugListSchema)
  slugs() {
    return this.catalog.slugs();
  }

  @Get('pujas/:slug')
  @ApiOperation({
    summary: 'A published puja, or `{ redirectTo }` when the slug was retired. 404 PUJA_NOT_FOUND.',
  })
  @ZodOk(pujaDetailSchema)
  detail(@Param('slug', slugPipe) slug: string): Promise<PujaDetail | { redirectTo: string }> {
    return this.catalog.detail(slug);
  }
}

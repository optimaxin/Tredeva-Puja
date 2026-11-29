import { Controller, Get, Param, Query, UseInterceptors } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { Public } from '../auth/decorators.js';
import { PublicCacheInterceptor } from '../catalog/public-cache.interceptor.js';
import {
  listQuerySchema,
  relatedSchema,
  slugSchema,
  videoDetailSchema,
  videoListSchema,
  type ListQuery,
} from './dto/schemas.js';
import { LibraryPublicService } from './library-public.service.js';

const slugPipe = new ZodValidationPipe(slugSchema);

/**
 * The public library: NO login, published videos only, metadata and markers (never a playable URL).
 * `Cache-Control: public, s-maxage=300, stale-while-revalidate=3600` on success (decision 16).
 */
@ApiTags('library')
@Public()
@UseInterceptors(PublicCacheInterceptor)
@Controller('library/videos')
export class LibraryPublicController {
  constructor(private readonly library: LibraryPublicService) {}

  @Get()
  @ApiOperation({
    summary:
      'Published videos (filters: q, deity, puja, festival, difficulty, access), newest first, keyset pagination',
  })
  @ZodOk(videoListSchema)
  list(@Query(new ZodValidationPipe(listQuerySchema)) q: ListQuery) {
    return this.library.list(q);
  }

  @Get(':slug')
  @ApiOperation({ summary: 'Metadata and markers of a published video. 404 VIDEO_NOT_FOUND.' })
  @ZodOk(videoDetailSchema)
  detail(@Param('slug', slugPipe) slug: string) {
    return this.library.detail(slug);
  }

  @Get(':slug/related')
  @ApiOperation({ summary: 'Next videos plus the upsell block (bookLive, samagri)' })
  @ZodOk(relatedSchema)
  related(@Param('slug', slugPipe) slug: string) {
    return this.library.related(slug);
  }
}

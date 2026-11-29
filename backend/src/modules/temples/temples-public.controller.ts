import { Controller, Get, Param, Query, UseInterceptors } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { Public } from '../auth/decorators.js';
import { PublicCacheInterceptor } from '../catalog/public-cache.interceptor.js';
import {
  publicTempleListSchema,
  publicTempleQuerySchema,
  publicTempleSchema,
  slugParamSchema,
  type PublicTempleQueryInput,
} from './dto/schemas.js';
import { TemplesPublicService } from './temples-public.service.js';

/**
 * The public temple directory: NO login, cacheable at the CDN, only temples that can take money (active temple + activated
 * linked account), and no private data (no bank, document, linked account or commission).
 */
@ApiTags('temples')
@Public()
@UseInterceptors(PublicCacheInterceptor)
@Controller('temples')
export class TemplesPublicController {
  constructor(private readonly temples: TemplesPublicService) {}

  @Get()
  @ApiOperation({
    summary: 'Temples that can accept offerings (?city=&deity=&q=&cursor=), by name',
  })
  @ZodOk(publicTempleListSchema)
  list(@Query(new ZodValidationPipe(publicTempleQuerySchema)) q: PublicTempleQueryInput) {
    return this.temples.list(q);
  }

  @Get(':slug')
  @ApiOperation({ summary: 'One temple by slug (404 TEMPLE_NOT_FOUND unless it is bookable)' })
  @ZodOk(publicTempleSchema)
  get(@Param('slug', new ZodValidationPipe(slugParamSchema)) slug: string) {
    return this.temples.get(slug);
  }
}

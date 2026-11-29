import { Controller, Get, Param, Query, UseInterceptors } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { Public } from '../auth/decorators.js';
import { PublicCacheInterceptor } from '../catalog/public-cache.interceptor.js';
import { slugParamSchema } from '../temples/dto/schemas.js';
import {
  idParamSchema,
  publicPujaListSchema,
  publicSlotListSchema,
  slotsQuerySchema,
  type SlotsQuery,
} from './dto/schemas.js';
import { ShortPublicCacheInterceptor } from './short-public-cache.interceptor.js';
import { TemplePujasPublicService } from './temple-pujas-public.service.js';

/** Public: a temple's pujas and their slots. No login. Never a stream or recording link, never the commission. */
@ApiTags('temple-pujas')
@Public()
@Controller()
export class TemplePujasPublicController {
  constructor(private readonly pujas: TemplePujasPublicService) {}

  @Get('temples/:slug/pujas')
  @UseInterceptors(PublicCacheInterceptor)
  @ApiOperation({
    summary: 'Active pujas of a bookable temple (404 TEMPLE_NOT_FOUND otherwise)',
  })
  @ZodOk(publicPujaListSchema)
  list(@Param('slug', new ZodValidationPipe(slugParamSchema)) slug: string) {
    return this.pujas.pujas(slug);
  }

  @Get('temple-pujas/:id/slots')
  @UseInterceptors(ShortPublicCacheInterceptor)
  @ApiOperation({
    summary:
      'Slots of a puja (?from=&to=, a YYYY-MM-DD IST day or an ISO instant; default the next 60 days) with seatsLeft and status open | full | closed',
  })
  @ZodOk(publicSlotListSchema)
  slots(
    @Param('id', new ZodValidationPipe(idParamSchema)) id: string,
    @Query(new ZodValidationPipe(slotsQuerySchema)) q: SlotsQuery,
  ) {
    return this.pujas.slots(id, q);
  }
}

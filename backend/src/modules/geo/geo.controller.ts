import { Body, Controller, Get, HttpCode, Param, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  geocodeRequestSchema,
  geocodeResponseSchema,
  pincodeParamSchema,
  pincodeResponseSchema,
  type GeocodeRequest,
  type GeocodeResponse,
  type PincodeResponse,
} from './dto/schemas.js';
import { GeocoderService } from './geocoder.service.js';
import { PincodeService } from './pincode.service.js';

const pincodePipe = new ZodValidationPipe(pincodeParamSchema);

@ApiTags('geo')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('geo')
export class GeoController {
  constructor(
    private readonly geocoder: GeocoderService,
    private readonly pincodes: PincodeService,
  ) {}

  /** Signed-in users only (global guard). Tighter than the global rate limit: 30 per minute per IP. */
  @Post('geocode')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Find the coordinates of an address. found=false when nothing matched; 503 GEOCODING_NOT_CONFIGURED without an AWS key; 502 GEOCODING_UNAVAILABLE when AWS is down.',
  })
  @ZodBody(geocodeRequestSchema)
  @ZodOk(geocodeResponseSchema)
  geocode(
    @Body(new ZodValidationPipe(geocodeRequestSchema)) body: GeocodeRequest,
  ): Promise<GeocodeResponse> {
    return this.geocoder.geocode(body);
  }

  /** Signed-in users only (global guard). 60 per minute per IP. */
  @Get('pincodes/:pincode')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'State, district and place names (City / Village options) for a 6-digit PIN code. 404 PINCODE_NOT_FOUND for an unknown PIN; 502 PINCODE_LOOKUP_UNAVAILABLE when India Post and the AWS fallback both fail.',
  })
  @ApiParam({ name: 'pincode', example: '411001', description: '6-digit Indian PIN code' })
  @ZodOk(pincodeResponseSchema)
  pincode(@Param('pincode', pincodePipe) pincode: string): Promise<PincodeResponse> {
    return this.pincodes.lookup(pincode);
  }
}

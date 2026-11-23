import { Module } from '@nestjs/common';
import { GeoController } from './geo.controller.js';
import { GeocoderService } from './geocoder.service.js';
import { PincodeCache } from './pincode-cache.js';
import { PincodeService } from './pincode.service.js';

@Module({
  controllers: [GeoController],
  providers: [GeocoderService, PincodeCache, PincodeService],
  exports: [GeocoderService, PincodeService],
})
export class GeoModule {}

import { Module } from '@nestjs/common';
import { DrizzleSamagriRepository } from './drizzle/drizzle-samagri.repository.js';
import { SAMAGRI_REPOSITORY } from './repositories/samagri.repository.js';

/** Persistence for kits, pickup points, stock and units, bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: SAMAGRI_REPOSITORY, useClass: DrizzleSamagriRepository }],
  exports: [SAMAGRI_REPOSITORY],
})
export class SamagriDataModule {}

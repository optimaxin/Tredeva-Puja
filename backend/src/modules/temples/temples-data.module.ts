import { Module } from '@nestjs/common';
import { DrizzleTemplesRepository } from './drizzle/drizzle-temples.repository.js';
import { TEMPLES_REPOSITORY } from './repositories/temples.repository.js';

/** Persistence for temples, onboarding and linked accounts, bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: TEMPLES_REPOSITORY, useClass: DrizzleTemplesRepository }],
  exports: [TEMPLES_REPOSITORY],
})
export class TemplesDataModule {}

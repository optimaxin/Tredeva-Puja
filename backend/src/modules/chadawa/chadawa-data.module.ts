import { Module } from '@nestjs/common';
import { DrizzleChadawaRepository } from './drizzle/drizzle-chadawa.repository.js';
import { CHADAWA_REPOSITORY } from './repositories/chadawa.repository.js';

/** Persistence for chadawa (offerings, config, quotes, transactions, receipts), bound to the interface. */
@Module({
  providers: [{ provide: CHADAWA_REPOSITORY, useClass: DrizzleChadawaRepository }],
  exports: [CHADAWA_REPOSITORY],
})
export class ChadawaDataModule {}

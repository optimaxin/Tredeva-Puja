import { Module } from '@nestjs/common';
import { DrizzleSettlementsRepository } from './drizzle/drizzle-settlements.repository.js';
import { SETTLEMENTS_REPOSITORY } from './repositories/settlements.repository.js';

@Module({
  providers: [{ provide: SETTLEMENTS_REPOSITORY, useClass: DrizzleSettlementsRepository }],
  exports: [SETTLEMENTS_REPOSITORY],
})
export class SettlementsDataModule {}

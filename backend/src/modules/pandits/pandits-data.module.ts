import { Module } from '@nestjs/common';
import { DrizzlePanditsRepository } from './drizzle/drizzle-pandits.repository.js';
import { DrizzleTrainingRepository } from './drizzle/drizzle-training.repository.js';
import { PANDITS_REPOSITORY } from './repositories/pandits.repository.js';
import { TRAINING_REPOSITORY } from './repositories/training.repository.js';

/** Persistence for pandits, bound to interfaces. Tests override these tokens with in-memory fakes. */
@Module({
  providers: [
    { provide: PANDITS_REPOSITORY, useClass: DrizzlePanditsRepository },
    { provide: TRAINING_REPOSITORY, useClass: DrizzleTrainingRepository },
  ],
  exports: [PANDITS_REPOSITORY, TRAINING_REPOSITORY],
})
export class PanditsDataModule {}

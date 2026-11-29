import { Module } from '@nestjs/common';
import { DrizzleTemplePujasRepository } from './drizzle/drizzle-temple-pujas.repository.js';
import { TEMPLE_PUJAS_REPOSITORY } from './repositories/temple-pujas.repository.js';

/** Persistence for temple pujas, slots and bookings, bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: TEMPLE_PUJAS_REPOSITORY, useClass: DrizzleTemplePujasRepository }],
  exports: [TEMPLE_PUJAS_REPOSITORY],
})
export class TemplePujasDataModule {}

import { Module } from '@nestjs/common';
import { DrizzleBookingsRepository } from './drizzle/drizzle-bookings.repository.js';
import { BOOKINGS_REPOSITORY } from './repositories/bookings.repository.js';

/** Persistence for bookings, bound to the interface. Tests override this token with the in-memory fake. */
@Module({
  providers: [{ provide: BOOKINGS_REPOSITORY, useClass: DrizzleBookingsRepository }],
  exports: [BOOKINGS_REPOSITORY],
})
export class BookingsDataModule {}

import { Module } from '@nestjs/common';
import { DrizzleDispatchRepository } from './drizzle/drizzle-dispatch.repository.js';
import { DISPATCH_REPOSITORY } from './repositories/dispatch.repository.js';

/** Persistence for dispatch runs, offers and door OTPs, bound to the interface. Tests override the token with the in-memory fake. */
@Module({
  providers: [{ provide: DISPATCH_REPOSITORY, useClass: DrizzleDispatchRepository }],
  exports: [DISPATCH_REPOSITORY],
})
export class DispatchDataModule {}

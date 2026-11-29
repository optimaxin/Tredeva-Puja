import { Module } from '@nestjs/common';
import { DrizzleTemplePortalRepository } from './drizzle/drizzle-temple-portal.repository.js';
import { TEMPLE_PORTAL_REPOSITORY } from './repositories/temple-portal.repository.js';

/** Persistence for the temple portal (memberships, change requests, stats and list queries), bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: TEMPLE_PORTAL_REPOSITORY, useClass: DrizzleTemplePortalRepository }],
  exports: [TEMPLE_PORTAL_REPOSITORY],
})
export class TemplePortalDataModule {}

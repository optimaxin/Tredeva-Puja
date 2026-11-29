import { Module } from '@nestjs/common';
import { DrizzleLibraryRepository } from './drizzle/drizzle-library.repository.js';
import { LIBRARY_REPOSITORY } from './repositories/library.repository.js';

/** Persistence for the library, bound to the interface. Tests override the token with the in-memory fake. */
@Module({
  providers: [{ provide: LIBRARY_REPOSITORY, useClass: DrizzleLibraryRepository }],
  exports: [LIBRARY_REPOSITORY],
})
export class LibraryDataModule {}

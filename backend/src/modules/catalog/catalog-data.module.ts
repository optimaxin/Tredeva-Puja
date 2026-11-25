import { Module } from '@nestjs/common';
import { DrizzleCatalogRepository } from './drizzle/drizzle-catalog.repository.js';
import { CATALOG_REPOSITORY } from './repositories/catalog.repository.js';

/** Persistence for the catalog, bound to the interface. Tests override this token with the in-memory fake. */
@Module({
  providers: [{ provide: CATALOG_REPOSITORY, useClass: DrizzleCatalogRepository }],
  exports: [CATALOG_REPOSITORY],
})
export class CatalogDataModule {}

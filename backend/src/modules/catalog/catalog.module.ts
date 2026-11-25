import { Logger, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import {
  AdminCatalogController,
  AdminCategoriesController,
  AdminDeitiesController,
} from './catalog-admin.controller.js';
import { CatalogAdminService } from './catalog-admin.service.js';
import { CatalogDataModule } from './catalog-data.module.js';
import { CatalogPublicController } from './catalog-public.controller.js';
import { CatalogPublicService } from './catalog-public.service.js';
import { PublicCacheInterceptor } from './public-cache.interceptor.js';
import {
  IMAGE_STORAGE,
  NotConfiguredImageStorage,
  type ImageStorage,
} from './storage/image-storage.js';
import { R2ImageStorage } from './storage/r2-image-storage.js';

export function createImageStorage(env: Env): ImageStorage {
  if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET) {
    return new R2ImageStorage(
      env.R2_ACCOUNT_ID,
      env.R2_ACCESS_KEY_ID,
      env.R2_SECRET_ACCESS_KEY,
      env.R2_BUCKET,
      env.R2_PUBLIC_BASE_URL,
    );
  }
  // Only reachable in APP_ENV=dev: staging/prod fail at boot without these (env validation).
  new Logger('CatalogModule').warn(
    'R2_* not set: catalog image uploads answer 503 STORAGE_NOT_CONFIGURED and pages show no images',
  );
  return new NotConfiguredImageStorage();
}

@Module({
  imports: [CatalogDataModule, IdentityDataModule, AuthModule],
  controllers: [
    CatalogPublicController,
    AdminCatalogController,
    AdminCategoriesController,
    AdminDeitiesController,
  ],
  providers: [
    { provide: IMAGE_STORAGE, inject: [ENV], useFactory: createImageStorage },
    CatalogPublicService,
    CatalogAdminService,
    PublicCacheInterceptor,
    AdminAuditInterceptor,
  ],
})
export class CatalogModule {}

import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { BOOKING_SAMAGRI_VIEW } from '../bookings/booking-detail-extras.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { KitSigner } from './kit-signing.js';
import { SamagriAdminController } from './samagri-admin.controller.js';
import { SamagriDataModule } from './samagri-data.module.js';
import { SamagriPanditController, SamagriPublicController } from './samagri-public.controller.js';
import { KIT_SIGNER, SamagriService } from './samagri.service.js';

/**
 * Samagri (slice 9e): kits, pickup points, stock, Ed25519-signed QR units, the public verify endpoint and the pandit scan.
 * Global so `BookingViewService` finds `BOOKING_SAMAGRI_VIEW` without importing this module (like tracking's extras).
 * Without `KIT_SIGNING_PRIVATE_KEY` issuing units is a 503; verification needs only the public key.
 */
@Global()
@Module({
  imports: [SamagriDataModule, BookingsModule, NotificationsModule, IdentityDataModule, AuthModule],
  controllers: [SamagriAdminController, SamagriPublicController, SamagriPanditController],
  providers: [
    {
      provide: KIT_SIGNER,
      inject: [ENV],
      useFactory: (env: Env) =>
        new KitSigner({
          privateKeyB64: env.KIT_SIGNING_PRIVATE_KEY,
          publicKeyB64: env.KIT_SIGNING_PUBLIC_KEY,
        }),
    },
    SamagriService,
    { provide: BOOKING_SAMAGRI_VIEW, useExisting: SamagriService },
    AdminAuditInterceptor,
  ],
  exports: [SamagriDataModule, SamagriService, BOOKING_SAMAGRI_VIEW],
})
export class SamagriModule {}

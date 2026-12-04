import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { CALL_REPOSITORY } from './call.repository.js';
import { CallsController, PanditCallsController } from './calls.controllers.js';
import { CallsService } from './calls.service.js';
import { DrizzleCallRepository } from './drizzle/drizzle-call.repository.js';
import { DrizzleMaskedCallRepository } from './drizzle/drizzle-masked-call.repository.js';
import { ExotelMaskedCallProvider } from './masked/exotel.provider.js';
import { MASKED_CALL_PROVIDER } from './masked/masked-call.provider.js';
import { MASKED_CALL_REPOSITORY } from './masked/masked-call.repository.js';
import {
  ExotelWebhookController,
  MaskedCallsController,
  PanditMaskedCallsController,
} from './masked/masked-calls.controllers.js';
import { MaskedCallsService } from './masked/masked-calls.service.js';
import { CALL_PARTY_PHONES, UserCallPartyPhones } from './masked/party-phones.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';

@Module({
  imports: [AuthModule, BookingsModule, IdentityDataModule],
  controllers: [
    CallsController,
    PanditCallsController,
    MaskedCallsController,
    PanditMaskedCallsController,
    ExotelWebhookController,
  ],
  providers: [
    { provide: CALL_REPOSITORY, useClass: DrizzleCallRepository },
    { provide: MASKED_CALL_REPOSITORY, useClass: DrizzleMaskedCallRepository },
    {
      provide: MASKED_CALL_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => new ExotelMaskedCallProvider(env),
    },
    { provide: CALL_PARTY_PHONES, useClass: UserCallPartyPhones },
    CallsService,
    MaskedCallsService,
  ],
  exports: [CallsService, MaskedCallsService],
})
export class CallsModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { CALL_REPOSITORY } from './call.repository.js';
import { CallsController, PanditCallsController } from './calls.controllers.js';
import { CallsService } from './calls.service.js';
import { DrizzleCallRepository } from './drizzle/drizzle-call.repository.js';

@Module({
  imports: [AuthModule, BookingsModule, IdentityDataModule],
  controllers: [CallsController, PanditCallsController],
  providers: [{ provide: CALL_REPOSITORY, useClass: DrizzleCallRepository }, CallsService],
  exports: [CallsService],
})
export class CallsModule {}

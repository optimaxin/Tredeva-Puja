import { Module } from '@nestjs/common';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { AdminPermissionsController, AdminStaffController } from './admin-staff.controller.js';
import { DrizzleStaffRepository } from './drizzle/drizzle-staff.repository.js';
import { STAFF_REPOSITORY } from './repositories/staff.repository.js';
import { StaffService } from './staff.service.js';

@Module({
  imports: [IdentityDataModule, AuthModule],
  controllers: [AdminStaffController, AdminPermissionsController],
  providers: [
    { provide: STAFF_REPOSITORY, useClass: DrizzleStaffRepository },
    StaffService,
    AdminAuditInterceptor,
  ],
})
export class StaffModule {}

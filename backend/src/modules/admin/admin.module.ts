import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';
import { AdminAuditInterceptor } from './audit/admin-audit.interceptor.js';

@Module({
  imports: [IdentityDataModule, AuthModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersService, AdminAuditInterceptor],
})
export class AdminModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AccountMergeService } from './account-merge.service.js';
import { AddressesController } from './addresses.controller.js';
import { AddressesService } from './addresses.service.js';
import { AuthController } from './auth.controller.js';
import { FamilyMembersController } from './family-members.controller.js';
import { FamilyMembersService } from './family-members.service.js';
import { IdentityDataModule } from './identity-data.module.js';
import { MeController } from './me.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [IdentityDataModule, AuthModule],
  controllers: [AuthController, MeController, AddressesController, FamilyMembersController],
  providers: [UsersService, AccountMergeService, AddressesService, FamilyMembersService],
  exports: [UsersService],
})
export class UsersModule {}

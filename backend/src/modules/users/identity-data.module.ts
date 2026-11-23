import { Module } from '@nestjs/common';
import { AUTH_USER_DIRECTORY } from '../auth/auth.guard.js';
import { DrizzleAddressesRepository } from './drizzle/drizzle-addresses.repository.js';
import { DrizzleAuditRepository } from './drizzle/drizzle-audit.repository.js';
import { DrizzleFamilyMembersRepository } from './drizzle/drizzle-family-members.repository.js';
import { DrizzleUsersRepository } from './drizzle/drizzle-users.repository.js';
import { ADDRESSES_REPOSITORY } from './repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from './repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from './repositories/family-members.repository.js';
import { USERS_REPOSITORY } from './repositories/users.repository.js';

/**
 * The persistence layer for identity, bound to interfaces. Tests override these tokens with
 * in-memory fakes. AuthModule, UsersModule and AdminModule all import this (no cycles).
 */
@Module({
  providers: [
    { provide: USERS_REPOSITORY, useClass: DrizzleUsersRepository },
    { provide: ADDRESSES_REPOSITORY, useClass: DrizzleAddressesRepository },
    { provide: FAMILY_MEMBERS_REPOSITORY, useClass: DrizzleFamilyMembersRepository },
    { provide: AUDIT_REPOSITORY, useClass: DrizzleAuditRepository },
    { provide: AUTH_USER_DIRECTORY, useExisting: USERS_REPOSITORY },
  ],
  exports: [
    USERS_REPOSITORY,
    ADDRESSES_REPOSITORY,
    FAMILY_MEMBERS_REPOSITORY,
    AUDIT_REPOSITORY,
    AUTH_USER_DIRECTORY,
  ],
})
export class IdentityDataModule {}

import type { Permission } from '../../../db/schema/permissions.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { ClaimsService } from '../../auth/claims.service.js';
import { FakeTokenVerifier } from '../../auth/testing/fake-token-verifier.js';
import { createInMemoryIdentity } from '../../users/testing/in-memory.js';
import { createTestCrypto } from '../../users/testing/test-crypto.js';
import { effectivePermissions, PERMISSIONS } from '../permissions.js';
import { StaffService } from '../staff.service.js';
import { InMemoryStaffRepository } from './in-memory.js';

/** StaffService wired to in-memory repositories and a fake Firebase. */
export function createStaffKit() {
  const identity = createInMemoryIdentity();
  const crypto = createTestCrypto();
  const verifier = new FakeTokenVerifier();
  const claims = new ClaimsService(verifier);
  const staffRepo = new InMemoryStaffRepository(identity.store);
  const service = new StaffService(staffRepo, identity.users, crypto, claims);
  const meta = { requestId: 'req-test', ip: '203.0.113.9' };

  /** A signed-up user whose email is on file (encrypted + blind index), like after /auth/session. */
  const signUp = (
    uid: string,
    email: string,
    roles: Parameters<typeof identity.users.seedUser>[1] = ['customer'],
  ) =>
    identity.users.seedUser(uid, roles, {
      displayName: uid,
      emailEnc: crypto.encrypt('users.email', email),
      emailHash: crypto.emailHash(email),
    });

  const asActor = (
    userId: string,
    uid: string,
    roles: AuthUser['roles'],
    granted: Permission[] = [],
  ): AuthUser => ({
    id: userId,
    firebaseUid: uid,
    roles,
    permissions: effectivePermissions(roles, granted),
    phoneVerified: false,
    mustChangePassword: false,
  });

  const admin = () => {
    const u = signUp(
      `admin-${Math.random().toString(36).slice(2, 8)}`,
      `admin-${Math.random().toString(36).slice(2, 8)}@example.com`,
      ['customer', 'admin'],
    );
    return asActor(u.id, u.firebaseUid, ['customer', 'admin']);
  };

  return {
    identity,
    crypto,
    verifier,
    staffRepo,
    service,
    meta,
    signUp,
    asActor,
    admin,
    PERMISSIONS,
  };
}

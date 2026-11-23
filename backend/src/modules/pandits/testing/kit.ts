import type { Permission } from '../../../db/schema/permissions.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { effectivePermissions, PERMISSIONS } from '../../staff/permissions.js';
import { ClaimsService } from '../../auth/claims.service.js';
import { FakeTokenVerifier } from '../../auth/testing/fake-token-verifier.js';
import { createInMemoryIdentity } from '../../users/testing/in-memory.js';
import { createTestCrypto } from '../../users/testing/test-crypto.js';
import { AdminPanditsService } from '../admin-pandits.service.js';
import { UnverifiedFundAccountValidator } from '../bank/fund-account-validator.js';
import { PanditApplicationService } from '../pandit-application.service.js';
import { PanditAvailabilityService } from '../pandit-availability.service.js';
import { PanditTrainingService } from '../pandit-training.service.js';
import { PanditVerificationService } from '../pandit-verification.service.js';
import { InMemoryFileStorage } from '../storage/in-memory-file-storage.js';
import { PanditViewService } from '../view.service.js';
import { createInMemoryPandits } from './in-memory.js';

/** Smallest bytes that sniff as each allowed type. */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 2),
]);
export const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(32, 3)]);

export const AADHAAR = '2345 6789 0123';
export const PAN = 'ABCDE1234F';
export const ACCOUNT = '123456789012';

let seq = 0;
/** A unique valid Aadhaar and PAN per call, so two applications in one test never collide. */
const nextIdentity = () => {
  seq += 1;
  return {
    aadhaar: `2345${String(seq).padStart(8, '0')}`,
    pan: `ABCDE${String(seq).padStart(4, '0')}F`,
  };
};

/** Everything wired with in-memory repositories, a fake Firebase and an in-memory bucket. */
export function createPanditsKit() {
  const identity = createInMemoryIdentity();
  const mem = createInMemoryPandits(identity.store);
  const crypto = createTestCrypto();
  const storage = new InMemoryFileStorage();
  const verifier = new FakeTokenVerifier();
  const claims = new ClaimsService(verifier);
  const view = new PanditViewService(mem.pandits);
  const application = new PanditApplicationService(
    mem.pandits,
    crypto,
    storage,
    new UnverifiedFundAccountValidator(),
    view,
  );
  const availability = new PanditAvailabilityService(mem.pandits, application);
  const training = new PanditTrainingService(mem.training, application);
  const verification = new PanditVerificationService(mem.pandits, mem.training, claims);
  const admin = new AdminPanditsService(
    mem.pandits,
    mem.training,
    identity.users,
    identity.audit,
    crypto,
    storage,
    view,
    verification,
  );

  const meta = { requestId: 'req-test', ip: '203.0.113.9' };

  const kit = {
    identity,
    mem,
    crypto,
    storage,
    verifier,
    view,
    application,
    availability,
    training,
    verification,
    admin,
    meta,
    /** A signed-in customer (phone verified). */
    applicant(uid = `u-${Math.random().toString(36).slice(2, 8)}`): AuthUser {
      const u = identity.users.seedUser(uid, ['customer'], { phoneVerifiedAt: new Date() });
      return {
        id: u.id,
        firebaseUid: uid,
        roles: ['customer'],
        permissions: [],
        phoneVerified: true,
        mustChangePassword: false,
      };
    },
    adminUser(uid = `admin-${Math.random().toString(36).slice(2, 8)}`): AuthUser {
      const u = identity.users.seedUser(uid, ['customer', 'admin']);
      return {
        id: u.id,
        firebaseUid: uid,
        roles: ['customer', 'admin'],
        permissions: [...PERMISSIONS],
        phoneVerified: false,
        mustChangePassword: false,
      };
    },
    /** A staff member holding exactly `permissions` (seeded role + rows, as the DB would have them). */
    staffUser(
      permissions: Permission[],
      uid = `staff-${Math.random().toString(36).slice(2, 8)}`,
    ): AuthUser {
      const u = identity.users.seedUser(uid, ['customer']);
      identity.users.seedStaff(u.id, permissions);
      return {
        id: u.id,
        firebaseUid: uid,
        roles: ['customer', 'staff'],
        permissions: effectivePermissions(['customer', 'staff'], permissions),
        phoneVerified: false,
        mustChangePassword: false,
      };
    },
    /** Fills every required part of the application (but does not submit it). */
    async fillApplication(userId: string, overrides: { aadhaar?: string; pan?: string } = {}) {
      const id = nextIdentity();
      await application.start(userId);
      await application.patch(userId, {
        fullName: 'Pt. Ramesh Sharma',
        dateOfBirth: '1985-04-12',
        gender: 'male',
        education: [
          { degree: 'Shastri', institution: 'Sampurnanand Sanskrit University', year: 2005 },
        ],
        experienceYears: 12,
        specializations: ['satyanarayan-katha', 'griha-pravesh'],
        languages: ['hi', 'sa'],
        serviceLocation: { latitude: 25.3176, longitude: 82.9739 },
        serviceRadiusKm: 15,
        serviceAddressText: 'Varanasi, Uttar Pradesh',
        aadhaarNumber: overrides.aadhaar ?? id.aadhaar,
        panNumber: overrides.pan ?? id.pan,
      });
      await application.saveDocument(userId, 'photo', JPEG, 'image/jpeg');
      await application.saveDocument(userId, 'aadhaar', JPEG, 'image/jpeg');
      await application.saveDocument(userId, 'pan', PDF, 'application/pdf');
      await application.saveBank(userId, {
        accountHolder: 'Ramesh Sharma',
        accountNumber: ACCOUNT,
        ifsc: 'SBIN0001234',
        bankName: 'State Bank of India',
      });
    },
    async submitted(userId: string) {
      await kit.fillApplication(userId);
      return kit.verification.submit(userId);
    },
    /** Drives an application to `trial_puja` through the real transitions. */
    async trial(userId: string, actor: AuthUser) {
      const p = await kit.submitted(userId);
      const when = new Date(Date.now() + 86_400_000).toISOString();
      await kit.verification.adminTransition(
        actor,
        p.id,
        {
          action: 'schedule_interview',
          scheduledAt: when,
          meetUrl: 'https://meet.google.com/abc-defg-hij',
        },
        meta,
      );
      return kit.verification.adminTransition(actor, p.id, { action: 'pass_interview' }, meta);
    },
  };
  return kit;
}

export type PanditsKit = ReturnType<typeof createPanditsKit>;

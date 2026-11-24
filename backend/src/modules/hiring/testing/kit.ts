import { PII_FIELDS } from '../../../common/crypto/pii-crypto.js';
import type { Env } from '../../../config/env.schema.js';
import { validateEnv } from '../../../config/env.js';
import type { Permission } from '../../../db/schema/permissions.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { ClaimsService } from '../../auth/claims.service.js';
import { FakeTokenVerifier } from '../../auth/testing/fake-token-verifier.js';
import { JPEG, PDF } from '../../pandits/testing/kit.js';
import { InMemoryFileStorage } from '../../pandits/storage/in-memory-file-storage.js';
import { createInMemoryPandits } from '../../pandits/testing/in-memory.js';
import { effectivePermissions, PERMISSIONS } from '../../staff/permissions.js';
import { UsersService } from '../../users/users.service.js';
import { createInMemoryIdentity } from '../../users/testing/in-memory.js';
import { createTestCrypto } from '../../users/testing/test-crypto.js';
import { NoopCaptchaVerifier, type CaptchaVerifier } from '../captcha.js';
import { HiringAccountService } from '../hiring-account.service.js';
import { HiringAdminService } from '../hiring-admin.service.js';
import { HiringApplicantService } from '../hiring-applicant.service.js';
import { HiringViewService } from '../hiring-view.service.js';
import { HiringWorkflowService } from '../hiring-workflow.service.js';
import { PasswordChangedService } from '../password-changed.service.js';
import type { HiringRecord } from '../repositories/records.js';
import { FakeFirebaseAccountAdmin } from './fake-firebase-account-admin.js';
import { createInMemoryHiring } from './in-memory.js';

export interface FillOverrides {
  aadhaar?: string;
  pan?: string;
  email?: string | null;
}

let seq = 0;
/** A unique valid Aadhaar and PAN per call, so two applications in one test never collide. */
export const nextIdentity = () => {
  seq += 1;
  return {
    aadhaar: `3456${String(seq).padStart(8, '0')}`,
    pan: `HIRED${String(seq).padStart(4, '0')}Z`,
  };
};

export const MEET = 'https://meet.google.com/abc-defg-hij';
export const IP = '203.0.113.7';
export const AFTER_TOMORROW = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

/** Everything hiring wired with in-memory repositories, a fake Firebase and an in-memory bucket. */
export function createHiringKit(options: { captcha?: CaptchaVerifier; env?: Partial<Env> } = {}) {
  const identity = createInMemoryIdentity();
  const pandits = createInMemoryPandits(identity.store);
  const mem = createInMemoryHiring(identity.store, pandits.store);
  const crypto = createTestCrypto();
  const storage = new InMemoryFileStorage();
  const verifier = new FakeTokenVerifier();
  const claims = new ClaimsService(verifier);
  const firebase = new FakeFirebaseAccountAdmin();
  const env = validateEnv({
    APP_ENV: 'dev',
    LOG_LEVEL: 'silent',
    APP_DOMAIN: 'staging.example.com',
  });
  const view = new HiringViewService(mem.hiring, crypto);
  const workflow = new HiringWorkflowService(mem.hiring);
  const applicant = new HiringApplicantService(
    mem.hiring,
    crypto,
    storage,
    options.captcha ?? new NoopCaptchaVerifier(),
    view,
    workflow,
  );
  const admin = new HiringAdminService(mem.hiring, identity.audit, storage, view, workflow);
  const accounts = new HiringAccountService(
    mem.hiring,
    identity.users,
    crypto,
    firebase,
    { ...env, ...options.env },
    claims,
  );
  const usersService = new UsersService(identity.users, crypto, claims);
  const passwordChanged = new PasswordChangedService(identity.users, firebase, usersService);
  const meta = { requestId: 'req-test', ip: '203.0.113.9' };

  const kit = {
    identity,
    pandits,
    mem,
    crypto,
    storage,
    verifier,
    firebase,
    view,
    workflow,
    applicant,
    admin,
    accounts,
    usersService,
    passwordChanged,
    meta,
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
    /** A fresh draft through the public service; returns the record and the one-time token. */
    async draft(): Promise<{ record: HiringRecord; token: string; referenceCode: string }> {
      const created = await applicant.createDraft({}, IP);
      const record = await applicant.authenticate(created.accessToken);
      if (!record) throw new Error('draft not found by its own token');
      return { record, token: created.accessToken, referenceCode: created.referenceCode };
    },
    /** Fills every required part of the application (documents and consent included), not submitted. */
    async fill(record: HiringRecord, overrides: FillOverrides = {}): Promise<HiringRecord> {
      const id = nextIdentity();
      await applicant.patch(
        record,
        {
          fullName: 'Pt. Ramesh Sharma',
          phone: '+919876543210',
          email: overrides.email === undefined ? 'ramesh@example.com' : overrides.email,
          city: 'Varanasi',
          state: 'Uttar Pradesh',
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
          weeklyAvailability: [
            { weekday: 1, start: '06:00', end: '12:00' },
            { weekday: 6, start: '06:00', end: '18:00' },
          ],
          aadhaarNumber: overrides.aadhaar ?? id.aadhaar,
          panNumber: overrides.pan ?? id.pan,
          consent: true,
        },
        IP,
      );
      const fresh = (await mem.hiring.findById(record.id))!;
      await applicant.saveDocument(fresh, 'photo', JPEG, 'image/jpeg');
      await applicant.saveDocument(fresh, 'aadhaar', JPEG, 'image/jpeg');
      await applicant.saveDocument(fresh, 'pan', PDF, 'application/pdf');
      return (await mem.hiring.findById(record.id))!;
    },
    async submitted(overrides: FillOverrides = {}) {
      const d = await kit.draft();
      const filled = await kit.fill(d.record, overrides);
      await applicant.submit(filled);
      return { ...d, record: (await mem.hiring.findById(d.record.id))! };
    },
    /** Submitted -> interview scheduled -> passed, through the real transitions. */
    async passed(actor: AuthUser, overrides: FillOverrides = {}) {
      const s = await kit.submitted(overrides);
      await workflow.adminTransition(
        actor,
        s.record.id,
        { action: 'schedule_interview', scheduledAt: AFTER_TOMORROW(), meetUrl: MEET },
        meta,
      );
      await workflow.adminTransition(actor, s.record.id, { action: 'pass' }, meta);
      return { ...s, record: (await mem.hiring.findById(s.record.id))! };
    },
    /** Accepts the three required documents. */
    async acceptRequiredDocuments(actor: AuthUser, applicationId: string) {
      for (const d of await mem.hiring.listDocuments(applicationId)) {
        if (d.kind === 'photo' || d.kind === 'aadhaar' || d.kind === 'pan') {
          await admin.reviewDocument(actor, applicationId, d.id, { review: 'accepted' }, meta);
        }
      }
    },
    /** Passed + documents accepted: ready for account creation. */
    async ready(actor: AuthUser, overrides: FillOverrides = {}) {
      const p = await kit.passed(actor, overrides);
      await kit.acceptRequiredDocuments(actor, p.record.id);
      return p;
    },
    decryptEmail: (envelope: string) => crypto.decrypt(PII_FIELDS.userEmail, envelope),
  };
  return kit;
}

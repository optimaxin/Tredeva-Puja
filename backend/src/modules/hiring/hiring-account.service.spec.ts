import { describe, expect, it } from 'vitest';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import { codeOf, errorOf } from '../pandits/testing/helpers.js';
import { createHiringKit } from './testing/kit.js';

const EMAIL = 'ramesh.pandit@example.com';
const PASSWORD = 'Sunrise-2026-pandit';

describe('HiringAccountService.create', () => {
  it('creates the Firebase login, the user, the roles and the pandit profile at trial_puja', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);

    const out = await kit.accounts.create(
      root,
      record.id,
      { loginEmail: EMAIL, temporaryPassword: PASSWORD },
      kit.meta,
    );
    expect(out).toMatchObject({
      loginEmail: EMAIL,
      temporaryPassword: PASSWORD,
      loginUrl: 'https://staging.example.com/en/sign-in',
    });

    // Firebase login with that password
    expect(kit.firebase.passwordOf(EMAIL)).toBe(PASSWORD);
    const uid = kit.firebase.accounts.get(EMAIL)!.uid;

    // the user row: forced password change, phone copied but NOT verified, email encrypted
    const user = kit.identity.store.users.find((u) => u.id === out.userId)!;
    expect(user).toMatchObject({
      firebaseUid: uid,
      mustChangePassword: true,
      phoneVerifiedAt: null,
      displayName: 'Pt. Ramesh Sharma',
    });
    expect(kit.crypto.decrypt(PII_FIELDS.userEmail, user.emailEnc!)).toBe(EMAIL);
    expect(user.emailHash).toBe(kit.crypto.emailHash(EMAIL));
    expect(kit.crypto.decrypt(PII_FIELDS.userPhone, user.phoneEnc!)).toBe('+919876543210');
    expect(user.passwordBaselineAt).toEqual(kit.firebase.validAfter.get(uid));
    expect(
      kit.identity.store.roles
        .filter((r) => r.userId === out.userId)
        .map((r) => r.role)
        .sort(),
    ).toEqual(['customer', 'pandit']);

    // the pandit profile: trial_puja, offline, identity + PAN carried over
    const profile = kit.pandits.store.profiles.find((p) => p.id === out.panditId)!;
    expect(profile).toMatchObject({
      userId: out.userId,
      status: 'trial_puja',
      isOnline: false,
      fullName: 'Pt. Ramesh Sharma',
      dateOfBirth: '1985-04-12',
      experienceYears: 12,
      languages: ['hi', 'sa'],
      // addendum 3: travel answers copied, no map pin (the pandit sets it later), city/state as text
      travelOutsideCity: true,
      travelOutsideIndia: false,
      travelRadiusKm: 250,
      serviceLatitude: null,
      serviceLongitude: null,
      serviceRadiusKm: null,
      serviceAddressText: 'Varanasi, Uttar Pradesh',
    });
    expect(profile.panHash).toBe(record.panHash);
    expect(profile.aadhaarHash).toBe(record.aadhaarHash);
    expect(kit.crypto.decrypt(PII_FIELDS.panditPan, profile.panEnc!)).toMatch(/^HIRED\d{4}Z$/);

    // documents copied (accepted, same storage path), weekly windows copied
    const docs = kit.pandits.store.documents.filter((d) => d.panditId === out.panditId);
    expect(docs.map((d) => d.kind).sort()).toEqual(['aadhaar', 'pan', 'photo']);
    expect(docs.every((d) => d.review === 'accepted')).toBe(true);
    for (const d of docs) expect(kit.storage.objects.has(d.storagePath)).toBe(true);
    expect(kit.pandits.store.weekly.get(out.panditId)).toEqual([
      { weekday: 1, start: '06:00', end: '12:00' },
      { weekday: 6, start: '06:00', end: '18:00' },
    ]);

    // events on both sides
    expect(kit.pandits.store.events.find((e) => e.panditId === out.panditId)).toMatchObject({
      fromStatus: null,
      toStatus: 'trial_puja',
      action: 'account_created',
      actorUserId: root.id,
    });
    const app = (await kit.mem.hiring.findById(record.id))!;
    expect(app).toMatchObject({ status: 'account_created', userId: out.userId });
    expect((await kit.mem.hiring.listEvents(record.id))[0]).toMatchObject({
      action: 'create_account',
      fromStatus: 'passed',
      toStatus: 'account_created',
    });
  });

  it('generates a 14-character readable password when none is given', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const out = await kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta);
    expect(out.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
    expect(kit.firebase.passwordOf(EMAIL)).toBe(out.temporaryPassword);
  });

  it('the password is in the response ONLY: not in the audit row, the events, the stores or the user', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const out = await kit.accounts.create(
      root,
      record.id,
      { loginEmail: EMAIL, temporaryPassword: PASSWORD },
      kit.meta,
    );
    const audit = kit.identity.store.audit.at(-1)!;
    expect(audit).toMatchObject({
      action: 'hiring.create_account',
      targetId: record.id,
      actorUserId: root.id,
    });
    const dump = JSON.stringify({
      audit: kit.identity.store.audit,
      users: kit.identity.store.users,
      hiring: kit.mem.store,
      pandits: kit.pandits.store,
    });
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain(EMAIL); // email is encrypted/hashed at rest, never in the audit row
    expect(JSON.stringify(audit.after)).toContain(out.userId);
    expect(JSON.stringify(audit.after)).toContain(out.panditId);
  });

  it('refuses unless the application passed (INVALID_TRANSITION), and a second time', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    expect(
      await codeOf(kit.accounts.create(root, s.record.id, { loginEmail: EMAIL }, kit.meta)),
    ).toBe('INVALID_TRANSITION');
    expect(kit.firebase.calls).not.toContain('createUser');

    const { record } = await kit.ready(root);
    await kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta);
    expect(
      await codeOf(
        kit.accounts.create(root, record.id, { loginEmail: 'other@example.com' }, kit.meta),
      ),
    ).toBe('INVALID_TRANSITION');
    expect(kit.firebase.accounts.size).toBe(1);
  });

  it('needs photo, aadhaar and pan ACCEPTED (409 DOCUMENTS_NOT_ACCEPTED), before touching Firebase', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.passed(root);
    const err = await errorOf(
      kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta),
    );
    expect(err).toMatchObject({
      code: 'DOCUMENTS_NOT_ACCEPTED',
      details: { missing: ['photo', 'aadhaar', 'pan'] },
    });
    expect(kit.firebase.calls).toEqual([]);
    // one rejected document still blocks
    const docs = await kit.mem.hiring.listDocuments(record.id);
    for (const d of docs)
      await kit.admin.reviewDocument(
        root,
        record.id,
        d.id,
        { review: d.kind === 'pan' ? 'rejected' : 'accepted' },
        kit.meta,
      );
    expect(
      (await errorOf(kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta)))
        .details,
    ).toEqual({ missing: ['pan'] });
  });

  it('EMAIL_IN_USE when a Trideva user already has that email, without saying whose', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    kit.identity.users.seedUser('someone', ['customer'], {
      emailHash: kit.crypto.emailHash(EMAIL),
    });
    const { record } = await kit.ready(root);
    const err = await errorOf(
      kit.accounts.create(
        root,
        record.id,
        { loginEmail: EMAIL.toUpperCase().toLowerCase() },
        kit.meta,
      ),
    );
    expect(err.code).toBe('EMAIL_IN_USE');
    expect(JSON.stringify(err)).not.toContain('someone');
    expect(kit.firebase.calls).toEqual([]);
  });

  it('EMAIL_IN_USE when Firebase already has that email for an account we own', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const owner = kit.identity.users.seedUser('fb-owned', ['customer']);
    kit.firebase.accounts.set(EMAIL, { uid: 'fb-owned', password: 'x', displayName: null });
    const { record } = await kit.ready(root);
    expect(
      await codeOf(kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta)),
    ).toBe('EMAIL_IN_USE');
    expect(kit.firebase.passwordOf(EMAIL)).toBe('x'); // untouched
    expect(owner.id).toBeTruthy();
    expect((await kit.mem.hiring.findById(record.id))!.status).toBe('passed');
  });

  it('retry safety: an orphan Firebase user (no Trideva row) from a crashed attempt is reused with the new password', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    kit.firebase.accounts.set(EMAIL, { uid: 'fb-orphan', password: 'stale', displayName: null });
    const { record } = await kit.ready(root);
    const out = await kit.accounts.create(
      root,
      record.id,
      { loginEmail: EMAIL, temporaryPassword: PASSWORD },
      kit.meta,
    );
    expect(kit.firebase.passwordOf(EMAIL)).toBe(PASSWORD);
    expect(kit.identity.store.users.find((u) => u.id === out.userId)!.firebaseUid).toBe(
      'fb-orphan',
    );
    expect(kit.firebase.deleted).toEqual([]);
  });

  it('orphan reuse needs lookup and reset support, else EMAIL_IN_USE', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    kit.firebase.accounts.set(EMAIL, { uid: 'fb-orphan', password: 'stale', displayName: null });
    kit.firebase.supportsLookup = false;
    const { record } = await kit.ready(root);
    expect(
      await codeOf(kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta)),
    ).toBe('EMAIL_IN_USE');
    kit.firebase.supportsLookup = true;
    kit.firebase.supportsPasswordReset = false;
    expect(
      await codeOf(kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta)),
    ).toBe('EMAIL_IN_USE');
  });

  it('compensation: if the database transaction fails, the Firebase user is deleted and nothing is left behind', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const usersBefore = kit.identity.store.users.length;
    kit.mem.store.createAccountFault = new Error('db exploded');
    await expect(
      kit.accounts.create(
        root,
        record.id,
        { loginEmail: EMAIL, temporaryPassword: PASSWORD },
        kit.meta,
      ),
    ).rejects.toThrow('db exploded');
    expect(kit.firebase.accounts.size).toBe(0);
    expect(kit.firebase.deleted).toHaveLength(1);
    expect(kit.identity.store.users).toHaveLength(usersBefore);
    expect(kit.pandits.store.profiles).toHaveLength(0);
    expect((await kit.mem.hiring.findById(record.id))!.status).toBe('passed');
    expect(kit.identity.store.audit.some((a) => a.action === 'hiring.create_account')).toBe(false);
    // and the retry then works
    kit.mem.store.createAccountFault = null;
    await expect(
      kit.accounts.create(
        root,
        record.id,
        { loginEmail: EMAIL, temporaryPassword: PASSWORD },
        kit.meta,
      ),
    ).resolves.toBeDefined();
  });

  it('a failing audit insert also rolls the conversion back and deletes the Firebase user', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    kit.identity.store.auditFault = new Error('audit down');
    await expect(
      kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta),
    ).rejects.toThrow('audit down');
    expect(kit.firebase.deleted).toHaveLength(1);
    expect(kit.pandits.store.profiles).toHaveLength(0);
  });

  it('a concurrent status change is 409 STATE_CHANGED and the Firebase user is deleted again', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const realCreate = kit.mem.hiring.createAccount.bind(kit.mem.hiring);
    kit.mem.hiring.createAccount = (input) => {
      kit.mem.store.applications.find((a) => a.id === record.id)!.status = 'rejected';
      return realCreate(input);
    };
    expect(
      await codeOf(kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta)),
    ).toBe('STATE_CHANGED');
    expect(kit.firebase.deleted).toHaveLength(1);
  });

  it('a provider outage is a generic 502 AUTH_UNAVAILABLE that never contains the password', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    kit.firebase.failCreate = new Error(`boom ${PASSWORD}`);
    const err = await errorOf(
      kit.accounts.create(
        root,
        record.id,
        { loginEmail: EMAIL, temporaryPassword: PASSWORD },
        kit.meta,
      ),
    );
    expect(err.code).toBe('AUTH_UNAVAILABLE');
    expect(JSON.stringify(err)).not.toContain(PASSWORD);
    expect((await kit.mem.hiring.findById(record.id))!.status).toBe('passed');
  });

  it('mirrors the roles into claims after the commit (a failure there does not undo the account)', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const out = await kit.accounts.create(root, record.id, { loginEmail: EMAIL }, kit.meta);
    const uid = kit.firebase.accounts.get(EMAIL)!.uid;
    expect(kit.verifier.claimWrites).toEqual([{ firebaseUid: uid, roles: ['customer', 'pandit'] }]);
    expect(out.userId).toBeTruthy();
  });

  it('unknown application is 404', async () => {
    const kit = createHiringKit();
    expect(
      await codeOf(
        kit.accounts.create(
          kit.adminUser(),
          '00000000-0000-4000-8000-000000000000',
          { loginEmail: EMAIL },
          kit.meta,
        ),
      ),
    ).toBe('APPLICATION_NOT_FOUND');
  });
});

describe('HiringAccountService.resetPassword', () => {
  async function created() {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const out = await kit.accounts.create(
      root,
      record.id,
      { loginEmail: EMAIL, temporaryPassword: PASSWORD },
      kit.meta,
    );
    // the pandit already changed it
    kit.identity.store.users.find((u) => u.id === out.userId)!.mustChangePassword = false;
    return { kit, root, record, out };
  }

  it('sets a new password in Firebase, forces a change again, audits without the password', async () => {
    const { kit, root, record, out } = await created();
    const reset = await kit.accounts.resetPassword(root, record.id, {}, kit.meta);
    expect(reset.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
    expect(kit.firebase.passwordOf(EMAIL)).toBe(reset.temporaryPassword);
    const user = kit.identity.store.users.find((u) => u.id === out.userId)!;
    expect(user.mustChangePassword).toBe(true);
    expect(user.passwordBaselineAt).toEqual(kit.firebase.validAfter.get(user.firebaseUid));
    const row = kit.identity.store.audit.at(-1)!;
    expect(row).toMatchObject({ action: 'hiring.reset_password', targetId: out.userId });
    expect(JSON.stringify(row)).not.toContain(reset.temporaryPassword);
  });

  it('accepts a typed password, and needs an account to exist', async () => {
    const { kit, root, record } = await created();
    expect(
      (
        await kit.accounts.resetPassword(
          root,
          record.id,
          { temporaryPassword: 'Another-Pass-77' },
          kit.meta,
        )
      ).temporaryPassword,
    ).toBe('Another-Pass-77');
    const s = await kit.submitted();
    expect(await codeOf(kit.accounts.resetPassword(root, s.record.id, {}, kit.meta))).toBe(
      'INVALID_TRANSITION',
    );
  });

  it('503 AUTH_NOT_CONFIGURED where the identity provider cannot reset passwords (dev REST fallback)', async () => {
    const { kit, root, record } = await created();
    kit.firebase.supportsPasswordReset = false;
    expect(await codeOf(kit.accounts.resetPassword(root, record.id, {}, kit.meta))).toBe(
      'AUTH_NOT_CONFIGURED',
    );
    const user = kit.identity.store.users[kit.identity.store.users.length - 1]!;
    expect(user.mustChangePassword).toBe(false); // nothing changed
  });

  it('a failing audit insert rolls the flag back', async () => {
    const { kit, root, record, out } = await created();
    kit.identity.store.auditFault = new Error('audit down');
    await expect(kit.accounts.resetPassword(root, record.id, {}, kit.meta)).rejects.toThrow(
      'audit down',
    );
    expect(kit.identity.store.users.find((u) => u.id === out.userId)!.mustChangePassword).toBe(
      false,
    );
  });
});

describe('PasswordChangedService', () => {
  async function pendingPandit() {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const { record } = await kit.ready(root);
    const out = await kit.accounts.create(
      root,
      record.id,
      { loginEmail: EMAIL, temporaryPassword: PASSWORD },
      kit.meta,
    );
    const user = kit.identity.store.users.find((u) => u.id === out.userId)!;
    const actor = {
      id: user.id,
      firebaseUid: user.firebaseUid,
      roles: ['customer', 'pandit'] as const,
      permissions: [],
      phoneVerified: false,
      mustChangePassword: true,
    };
    return { kit, user, actor: { ...actor, roles: [...actor.roles] } };
  }

  it('refuses while the password is still the temporary one (Firebase did not move)', async () => {
    const { kit, user, actor } = await pendingPandit();
    expect(await codeOf(kit.passwordChanged.confirm(actor))).toBe('PASSWORD_NOT_CHANGED');
    expect(user.mustChangePassword).toBe(true);
  });

  it('clears the flag once Firebase shows the password changed, and is idempotent', async () => {
    const { kit, user, actor } = await pendingPandit();
    kit.firebase.simulateClientPasswordChange(user.firebaseUid);
    const me = await kit.passwordChanged.confirm(actor);
    expect(me.mustChangePassword).toBe(false);
    expect(user.mustChangePassword).toBe(false);
    expect((await kit.passwordChanged.confirm(actor)).mustChangePassword).toBe(false);
  });

  it('trusts the call where verification is impossible (dev REST fallback) or no baseline was recorded', async () => {
    const a = await pendingPandit();
    a.kit.firebase.canVerifyPasswordChange = false;
    expect((await a.kit.passwordChanged.confirm(a.actor)).mustChangePassword).toBe(false);
    const b = await pendingPandit();
    b.user.passwordBaselineAt = null;
    expect((await b.kit.passwordChanged.confirm(b.actor)).mustChangePassword).toBe(false);
  });

  it('a user with nothing pending just gets their profile', async () => {
    const kit = createHiringKit();
    const u = kit.identity.users.seedUser('plain', ['customer']);
    const me = await kit.passwordChanged.confirm({
      id: u.id,
      firebaseUid: 'plain',
      roles: ['customer'],
      permissions: [],
      phoneVerified: false,
      mustChangePassword: false,
    });
    expect(me).toMatchObject({ id: u.id, mustChangePassword: false });
  });
});

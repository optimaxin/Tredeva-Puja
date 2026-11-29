import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import { AccountAdminUnsupportedError } from '../hiring/firebase/firebase-account-admin.js';
import { PasswordChangedService } from '../hiring/password-changed.service.js';
import { errorOf } from '../pandits/testing/helpers.js';
import { UsersService } from '../users/users.service.js';
import { seedTemple, codeOf } from './testing/fixtures.js';
import { ADMIN_USER, META, createTemplePortalKit } from './testing/kit.js';
import { issuePortalUserSchema } from './dto/schemas.js';
import type { TempleScopedRequest } from './temple-scope.guard.js';
import { httpContext } from '../auth/testing/http-context.js';

const EMAIL = 'trust.office@kashitemple.example';
const PASSWORD = 'Sunrise-2026-temple';
const admin = ADMIN_USER;

async function world() {
  const k = createTemplePortalKit();
  const A = await seedTemple(k);
  const B = await seedTemple(k);
  return { k, A, B };
}
const issue = (
  k: ReturnType<typeof createTemplePortalKit>,
  templeId: string,
  over: Record<string, unknown> = {},
) =>
  k.accounts.issue(
    admin,
    templeId,
    {
      loginEmail: EMAIL,
      displayName: 'Trust Office',
      portalRole: 'manager',
      temporaryPassword: PASSWORD,
      ...over,
    } as never,
    META,
  );

describe('issuing a portal login', () => {
  it('creates the Firebase login, the user (forced password change), the temple_admin role and the membership', async () => {
    const { k, A } = await world();
    const out = await issue(k, A.temple.id);
    expect(out).toMatchObject({
      loginEmail: EMAIL,
      temporaryPassword: PASSWORD,
      loginUrl: 'https://staging.example.com/en/temple-portal/sign-in',
    });
    expect(k.firebase.passwordOf(EMAIL)).toBe(PASSWORD);
    const uid = k.firebase.accounts.get(EMAIL)!.uid;
    const user = k.identity.store.users.find((u) => u.id === out.userId)!;
    expect(user).toMatchObject({
      firebaseUid: uid,
      mustChangePassword: true,
      displayName: 'Trust Office',
    });
    expect(k.crypto.decrypt(PII_FIELDS.userEmail, user.emailEnc!)).toBe(EMAIL);
    expect(user.emailHash).toBe(k.crypto.emailHash(EMAIL));
    expect(user.passwordBaselineAt).toEqual(k.firebase.validAfter.get(uid));
    expect(
      k.identity.store.roles
        .filter((r) => r.userId === out.userId)
        .map((r) => r.role)
        .sort(),
    ).toEqual(['customer', 'temple_admin']);
    expect(k.portalRepo.members.get(out.userId)).toMatchObject({
      templeId: A.temple.id,
      portalRole: 'manager',
      status: 'active',
      displayName: 'Trust Office',
      createdBy: admin.id,
    });
    // role claims are mirrored (a UI hint only)
    expect(k.verifier.claimWrites).toEqual([
      { firebaseUid: uid, roles: ['customer', 'temple_admin'] },
    ]);
  });

  it('generates a readable 14-character password when none is typed', async () => {
    const { k, A } = await world();
    const out = await k.accounts.issue(
      admin,
      A.temple.id,
      { loginEmail: EMAIL, displayName: 'Trust Office', portalRole: 'viewer' },
      META,
    );
    expect(out.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
    expect(k.firebase.passwordOf(EMAIL)).toBe(out.temporaryPassword);
  });

  it('the password is in the response ONLY: not in the audit, the stores, a notification, the queue or an e-mail', async () => {
    const { k, A } = await world();
    const out = await issue(k, A.temple.id);
    await k.pump();
    const audit = k.portalRepo.audits.at(-1)!;
    expect(audit).toMatchObject({
      actorId: admin.id,
      action: 'temple_portal.user.issue',
      targetType: 'temple_user',
      targetId: out.userId,
    });
    expect(audit.after).toMatchObject({ templeId: A.temple.id, portalRole: 'manager' });
    const dump = JSON.stringify({
      audits: k.portalRepo.audits,
      users: k.identity.store.users,
      members: [...k.portalRepo.members.values()],
      outbox: k.repo.outbox,
      notifications: k.notificationsRepo.notifications,
      emails: k.recorder.sent,
      requests: [...k.portalRepo.requests.values()],
    });
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain(EMAIL);
  });

  it('never writes the password to a log, on success or on failure', async () => {
    const { k, A } = await world();
    const calls: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      vi.spyOn(Logger.prototype, m).mockImplementation((...a: unknown[]) => void calls.push(a)),
    );
    const other = { ...k.firebase };
    void other;
    await issue(k, A.temple.id);
    k.firebase.failCreate = new Error(`boom ${PASSWORD}`);
    await issue(k, A.temple.id, { loginEmail: 'second@kashitemple.example' }).catch(
      () => undefined,
    );
    k.firebase.failCreate = null;
    k.firebase.failDelete = true;
    k.portalRepo.createAccountFault = new Error(`db ${PASSWORD}`);
    await issue(k, A.temple.id, { loginEmail: 'third@kashitemple.example' }).catch(() => undefined);
    spies.forEach((s) => s.mockRestore());
    expect(JSON.stringify(calls)).not.toContain(PASSWORD);
  });

  it('EMAIL_IN_USE when any Trideva user has that email, without saying whose', async () => {
    const { k, A } = await world();
    await issue(k, A.temple.id);
    const err = await errorOf(issue(k, A.temple.id, { displayName: 'Someone else' }));
    expect(err.code).toBe('EMAIL_IN_USE');
    expect(JSON.stringify(err)).not.toMatch(/Trust Office|manager|kashitemple/);
    // also when the email belongs to an ordinary customer
    const customer = k.user();
    const row = k.identity.store.users.find((u) => u.id === customer.id)!;
    row.emailHash = k.crypto.emailHash('customer@elsewhere.example');
    expect(await codeOf(issue(k, A.temple.id, { loginEmail: 'customer@elsewhere.example' }))).toBe(
      'EMAIL_IN_USE',
    );
  });

  it('retry safety: an orphan Firebase user from a crashed attempt is reused; one that belongs to a Trideva user is not', async () => {
    const { k, A } = await world();
    await k.firebase.createUser({
      email: EMAIL,
      password: 'old-orphan-password1',
      displayName: null,
    });
    const out = await issue(k, A.temple.id);
    expect(k.firebase.passwordOf(EMAIL)).toBe(PASSWORD);
    expect(k.identity.store.users.find((u) => u.id === out.userId)!.firebaseUid).toBe(
      k.firebase.accounts.get(EMAIL)!.uid,
    );
    // a Firebase account that a Trideva user owns
    const created = await k.firebase.createUser({
      email: 'owned@example.com',
      password: 'whatever12345',
      displayName: null,
    });
    k.identity.users.seedUser(created.uid, ['customer']);
    expect(await codeOf(issue(k, A.temple.id, { loginEmail: 'owned@example.com' }))).toBe(
      'EMAIL_IN_USE',
    );
    // no lookup support: cannot prove an orphan, so EMAIL_IN_USE
    await k.firebase.createUser({
      email: 'orphan2@example.com',
      password: 'whatever12345',
      displayName: null,
    });
    k.firebase.supportsLookup = false;
    expect(await codeOf(issue(k, A.temple.id, { loginEmail: 'orphan2@example.com' }))).toBe(
      'EMAIL_IN_USE',
    );
  });

  it('compensation: if the database transaction fails the Firebase user is deleted and nothing is left; the retry works', async () => {
    const { k, A } = await world();
    const users = k.identity.store.users.length;
    k.portalRepo.createAccountFault = new Error('db exploded');
    await expect(issue(k, A.temple.id)).rejects.toThrow('db exploded');
    expect(k.firebase.accounts.size).toBe(0);
    expect(k.firebase.deleted).toHaveLength(1);
    expect(k.identity.store.users).toHaveLength(users);
    expect(k.portalRepo.members.size).toBe(0);
    expect(k.portalRepo.audits.some((x) => x.action === 'temple_portal.user.issue')).toBe(false);
    await expect(issue(k, A.temple.id)).resolves.toBeDefined();
  });

  it('a provider outage is a generic 502 AUTH_UNAVAILABLE without the password; an unknown temple is a 404 before Firebase is touched', async () => {
    const { k, A } = await world();
    k.firebase.failCreate = new Error(`boom ${PASSWORD}`);
    const err = await errorOf(issue(k, A.temple.id));
    expect(err.code).toBe('AUTH_UNAVAILABLE');
    expect(JSON.stringify(err)).not.toContain(PASSWORD);
    k.firebase.failCreate = null;
    k.firebase.calls.length = 0;
    expect(await codeOf(issue(k, randomUUID()))).toBe('TEMPLE_NOT_FOUND');
    expect(k.firebase.calls).toEqual([]);
  });

  it('a user belongs to exactly one temple and a temple can have several users', async () => {
    const { k, A, B } = await world();
    const u1 = await issue(k, A.temple.id);
    k.time.now = new Date(k.time.now.getTime() + 1000); // members are listed oldest first
    const u2 = await issue(k, A.temple.id, {
      loginEmail: 'second@kashitemple.example',
      portalRole: 'viewer',
    });
    await issue(k, B.temple.id, { loginEmail: 'other@othertemple.example', portalRole: 'owner' });
    expect((await k.accounts.list(A.temple.id)).map((m) => m.userId)).toEqual([
      u1.userId,
      u2.userId,
    ]);
    expect((await k.accounts.list(B.temple.id)).map((m) => m.portalRole)).toEqual(['owner']);
    expect(await codeOf(k.accounts.list(randomUUID()))).toBe('TEMPLE_NOT_FOUND');
  });

  it('the issue body: email normalised, a typed password needs 10+ characters with a letter and a digit, roles are the three', () => {
    const ok = issuePortalUserSchema.safeParse({
      loginEmail: '  Office@Temple.Example ',
      displayName: ' Trust Office ',
      portalRole: 'owner',
      temporaryPassword: 'abcdefghi1',
    });
    expect(ok.success && ok.data).toMatchObject({
      loginEmail: 'office@temple.example',
      displayName: 'Trust Office',
    });
    for (const bad of [
      { portalRole: 'admin' },
      { temporaryPassword: 'short1' },
      { temporaryPassword: 'allletterspassword' },
      { loginEmail: 'not-an-email' },
      { displayName: '   ' },
      { extra: 1 },
    ]) {
      expect(
        issuePortalUserSchema.safeParse({
          loginEmail: 'a@b.example',
          displayName: 'N',
          portalRole: 'viewer',
          ...bad,
        }).success,
      ).toBe(false);
    }
  });
});

describe("the portal user's first sign-in and the credential lifecycle", () => {
  it('is kept out until the temporary password is replaced, then admitted', async () => {
    const { k, A } = await world();
    const out = await issue(k, A.temple.id);
    const user = (await k.identity.users.findAuthUser(k.firebase.accounts.get(EMAIL)!.uid))!;
    expect(user).toMatchObject({ id: out.userId, mustChangePassword: true });
    const ctx = () => httpContext({ user }, () => undefined, class X {});
    await expect(k.guard.canActivate(ctx())).rejects.toMatchObject({
      response: { code: 'PASSWORD_CHANGE_REQUIRED' },
    });
    const usersService = new UsersService(k.identity.users, k.crypto, k.claims);
    const passwordChanged = new PasswordChangedService(k.identity.users, k.firebase, usersService);
    expect(await codeOf(passwordChanged.confirm(user))).toBe('PASSWORD_NOT_CHANGED');
    k.firebase.simulateClientPasswordChange(k.firebase.accounts.get(EMAIL)!.uid);
    await passwordChanged.confirm(user);
    const fresh = (await k.identity.users.findAuthUser(user.firebaseUid))!;
    expect(fresh.mustChangePassword).toBe(false);
    const req = { user: fresh } as unknown as TempleScopedRequest;
    await expect(
      k.guard.canActivate(
        httpContext(req as unknown as Record<string, unknown>, () => undefined, class X {}),
      ),
    ).resolves.toBe(true);
    expect(req.templeScope).toMatchObject({ templeId: A.temple.id, portalRole: 'manager' });
  });

  it('reset: a new one-time password, the change is forced again, the old password is replaced, the audit has no password', async () => {
    const { k, A } = await world();
    const out = await issue(k, A.temple.id);
    const uid = k.firebase.accounts.get(EMAIL)!.uid;
    k.firebase.simulateClientPasswordChange(uid, 'My-own-new-Passw0rd');
    await new PasswordChangedService(
      k.identity.users,
      k.firebase,
      new UsersService(k.identity.users, k.crypto, k.claims),
    ).confirm({
      id: out.userId,
      firebaseUid: uid,
      roles: [],
      permissions: [],
      phoneVerified: false,
      mustChangePassword: true,
    });
    expect(k.identity.store.users.find((u) => u.id === out.userId)!.mustChangePassword).toBe(false);
    const r = await k.accounts.resetPassword(admin, A.temple.id, out.userId, {}, META);
    expect(r).toMatchObject({
      userId: out.userId,
      loginUrl: 'https://staging.example.com/en/temple-portal/sign-in',
    });
    expect(r.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
    expect(k.firebase.passwordOf(EMAIL)).toBe(r.temporaryPassword);
    const user = k.identity.store.users.find((u) => u.id === out.userId)!;
    expect(user.mustChangePassword).toBe(true);
    expect(user.passwordBaselineAt).toEqual(k.firebase.validAfter.get(uid));
    const audit = k.portalRepo.audits.at(-1)!;
    expect(audit).toMatchObject({
      actorId: admin.id,
      action: 'temple_portal.user.reset_password',
      targetId: out.userId,
    });
    expect(JSON.stringify(k.portalRepo.audits)).not.toContain(r.temporaryPassword);
    // a typed password is accepted too
    const typed = await k.accounts.resetPassword(
      admin,
      A.temple.id,
      out.userId,
      { temporaryPassword: 'Typed-Temp-Pass9' },
      META,
    );
    expect(typed.temporaryPassword).toBe('Typed-Temp-Pass9');
  });

  it("reset: another temple's user or an unknown user is 404; a provider that cannot reset is 503 and changes nothing", async () => {
    const { k, A, B } = await world();
    const out = await issue(k, A.temple.id);
    expect(await codeOf(k.accounts.resetPassword(admin, B.temple.id, out.userId, {}, META))).toBe(
      'PORTAL_USER_NOT_FOUND',
    );
    expect(await codeOf(k.accounts.resetPassword(admin, A.temple.id, randomUUID(), {}, META))).toBe(
      'PORTAL_USER_NOT_FOUND',
    );
    const before = k.firebase.passwordOf(EMAIL);
    k.firebase.supportsPasswordReset = false;
    const err = await errorOf(k.accounts.resetPassword(admin, A.temple.id, out.userId, {}, META));
    expect(err.code).toBe('AUTH_NOT_CONFIGURED');
    expect(k.firebase.passwordOf(EMAIL)).toBe(before);
    void AccountAdminUnsupportedError;
  });

  it('disable locks the user out on the very next request; enable lets them back; role and name can be changed', async () => {
    const { k, A, B } = await world();
    const out = await issue(k, A.temple.id);
    const uid = k.firebase.accounts.get(EMAIL)!.uid;
    k.firebase.simulateClientPasswordChange(uid);
    k.identity.store.users.find((u) => u.id === out.userId)!.mustChangePassword = false;
    const authUser = (await k.identity.users.findAuthUser(uid))!;
    const enter = () =>
      k.guard.canActivate(httpContext({ user: authUser }, () => undefined, class X {}));
    await expect(enter()).resolves.toBe(true);
    const off = await k.accounts.disable(admin, A.temple.id, out.userId, META);
    expect(off).toMatchObject({ status: 'disabled', userId: out.userId });
    await expect(enter()).rejects.toMatchObject({ response: { code: 'TEMPLE_ACCESS_DENIED' } });
    expect((await k.accounts.list(A.temple.id))[0]).toMatchObject({ status: 'disabled' });
    const on = await k.accounts.enable(admin, A.temple.id, out.userId, META);
    expect(on.status).toBe('active');
    await expect(enter()).resolves.toBe(true);
    const upd = await k.accounts.update(
      admin,
      A.temple.id,
      out.userId,
      { portalRole: 'viewer', displayName: 'Trust Office (read only)' },
      META,
    );
    expect(upd).toMatchObject({ portalRole: 'viewer', displayName: 'Trust Office (read only)' });
    expect(k.identity.store.users.find((u) => u.id === out.userId)!.displayName).toBe(
      'Trust Office (read only)',
    );
    expect(k.portalRepo.audits.map((x) => x.action).slice(-4)).toEqual([
      'temple_portal.user.issue',
      'temple_portal.user.disable',
      'temple_portal.user.enable',
      'temple_portal.user.update',
    ]);
    // each of these is scoped to the temple in the path
    for (const call of [
      () => k.accounts.disable(admin, B.temple.id, out.userId, META),
      () => k.accounts.enable(admin, B.temple.id, out.userId, META),
      () => k.accounts.update(admin, B.temple.id, out.userId, { portalRole: 'owner' }, META),
    ])
      expect(await codeOf(call())).toBe('PORTAL_USER_NOT_FOUND');
    expect(k.portalRepo.members.get(out.userId)).toMatchObject({
      portalRole: 'viewer',
      status: 'active',
    });
  });

  it('the masked e-mail in the admin list never shows the address', async () => {
    const { k, A } = await world();
    await issue(k, A.temple.id);
    const [row] = await k.accounts.list(A.temple.id);
    expect(row!.loginEmail).toBe('t***@kashitemple.example');
    expect(row).toMatchObject({
      displayName: 'Trust Office',
      portalRole: 'manager',
      status: 'active',
      mustChangePassword: true,
      lastSeenAt: null,
    });
    expect(JSON.stringify(row)).not.toContain('trust.office');
  });
});

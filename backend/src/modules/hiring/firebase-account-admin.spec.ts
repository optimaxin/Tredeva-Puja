import type { Auth } from 'firebase-admin/auth';
import { describe, expect, it } from 'vitest';
import {
  AccountAdminFailure,
  AccountAdminUnsupportedError,
  AdminSdkAccountAdmin,
  EmailAlreadyExistsError,
  NotConfiguredAccountAdmin,
  RestSignUpAccountAdmin,
} from './firebase/firebase-account-admin.js';
import { codeOf } from '../pandits/testing/helpers.js';

const fbError = (code: string) => Object.assign(new Error(`firebase says ${code}`), { code });

describe('AdminSdkAccountAdmin', () => {
  it('creates a verified-email user and maps email-already-exists', async () => {
    const calls: unknown[] = [];
    const auth = {
      createUser: (input: unknown) => {
        calls.push(input);
        return Promise.resolve({ uid: 'u1' });
      },
    } as unknown as Auth;
    const admin = new AdminSdkAccountAdmin(auth);
    expect(admin.canVerifyPasswordChange).toBe(true);
    expect(
      await admin.createUser({ email: 'a@b.co', password: 'pw-1234567', displayName: 'Asha' }),
    ).toEqual({ uid: 'u1' });
    expect(calls[0]).toEqual({
      email: 'a@b.co',
      password: 'pw-1234567',
      emailVerified: true,
      displayName: 'Asha',
    });

    const dup = new AdminSdkAccountAdmin({
      createUser: () => Promise.reject(fbError('auth/email-already-exists')),
    } as unknown as Auth);
    await expect(
      dup.createUser({ email: 'a@b.co', password: 'x', displayName: null }),
    ).rejects.toBeInstanceOf(EmailAlreadyExistsError);
  });

  it('wraps other failures without the password or the SDK message', async () => {
    const admin = new AdminSdkAccountAdmin({
      createUser: () => Promise.reject(fbError('auth/invalid-password')),
    } as unknown as Auth);
    const err = (await admin
      .createUser({ email: 'a@b.co', password: 'sekret-pw-1', displayName: null })
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(AccountAdminFailure);
    expect(err.message).toBe('Firebase createUser failed (auth/invalid-password)');
    expect(err.message).not.toContain('sekret');
  });

  it('looks users up, deletes (a missing user is fine), sets passwords and reads tokensValidAfterTime', async () => {
    const auth = {
      getUserByEmail: (e: string) =>
        e === 'known@x.co'
          ? Promise.resolve({ uid: 'k1' })
          : Promise.reject(fbError('auth/user-not-found')),
      deleteUser: (uid: string) =>
        uid === 'gone' ? Promise.reject(fbError('auth/user-not-found')) : Promise.resolve(),
      updateUser: () => Promise.resolve({}),
      getUser: () => Promise.resolve({ tokensValidAfterTime: 'Tue, 01 Sep 2026 10:00:00 GMT' }),
    } as unknown as Auth;
    const admin = new AdminSdkAccountAdmin(auth);
    expect(await admin.findUidByEmail('known@x.co')).toBe('k1');
    expect(await admin.findUidByEmail('nobody@x.co')).toBeNull();
    await expect(admin.deleteUser('gone')).resolves.toBeUndefined();
    await expect(admin.deleteUser('u1')).resolves.toBeUndefined();
    await expect(admin.setPassword('u1', 'new-pw-12345')).resolves.toBeUndefined();
    expect(await admin.getTokensValidAfter('u1')).toEqual(new Date('2026-09-01T10:00:00Z'));
    const none = new AdminSdkAccountAdmin({
      getUser: () => Promise.resolve({}),
    } as unknown as Auth);
    expect(await none.getTokensValidAfter('u1')).toBeNull();
  });
});

describe('RestSignUpAccountAdmin (dev only)', () => {
  const ok = (body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  const fail = (message: string) =>
    Promise.resolve(new Response(JSON.stringify({ error: { message } }), { status: 400 }));

  it('signs up through accounts:signUp, sets the display name, and can delete the user it created', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const admin = new RestSignUpAccountAdmin('WEBKEY', ((url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      calls.push({ url, body });
      if (url.includes('accounts:signUp')) return ok({ localId: 'uid-9', idToken: 'ID-TOKEN' });
      return ok({});
    }) as unknown as typeof fetch);
    expect(admin.canVerifyPasswordChange).toBe(false);
    expect(
      await admin.createUser({ email: 'a@b.co', password: 'pw-1234567', displayName: 'Asha' }),
    ).toEqual({ uid: 'uid-9' });
    expect(calls[0]!.url).toContain('identitytoolkit.googleapis.com/v1/accounts:signUp?key=WEBKEY');
    expect(calls[0]!.body).toEqual({
      email: 'a@b.co',
      password: 'pw-1234567',
      returnSecureToken: true,
    });
    expect(calls[1]!.url).toContain('accounts:update');
    await admin.deleteUser('uid-9');
    expect(calls[2]!.url).toContain('accounts:delete');
    expect(calls[2]!.body).toEqual({ idToken: 'ID-TOKEN' });
    await admin.deleteUser('uid-9'); // already gone: no second call
    expect(calls).toHaveLength(3);
  });

  it('maps EMAIL_EXISTS, hides other errors behind a generic failure, and cannot do admin things', async () => {
    const dup = new RestSignUpAccountAdmin('K', () => fail('EMAIL_EXISTS'));
    await expect(
      dup.createUser({ email: 'a@b.co', password: 'x', displayName: null }),
    ).rejects.toBeInstanceOf(EmailAlreadyExistsError);
    const weak = new RestSignUpAccountAdmin('K', () =>
      fail('WEAK_PASSWORD : Password should be at least 6 characters'),
    );
    const err = (await weak
      .createUser({ email: 'a@b.co', password: 'abc', displayName: null })
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(AccountAdminFailure);
    expect(err.message).not.toContain('abc');
    expect(await weak.findUidByEmail()).toBeNull();
    expect(await weak.getTokensValidAfter()).toBeNull();
    await expect(weak.setPassword()).rejects.toBeInstanceOf(AccountAdminUnsupportedError);
    const down = new RestSignUpAccountAdmin('K', () => Promise.reject(new Error('net')));
    await expect(
      down.createUser({ email: 'a@b.co', password: 'x', displayName: null }),
    ).rejects.toBeInstanceOf(AccountAdminFailure);
  });
});

describe('NotConfiguredAccountAdmin', () => {
  it('answers 503 AUTH_NOT_CONFIGURED for everything', async () => {
    const admin = new NotConfiguredAccountAdmin();
    expect(admin.isConfigured()).toBe(false);
    expect(await codeOf(admin.createUser())).toBe('AUTH_NOT_CONFIGURED');
    expect(await codeOf(admin.findUidByEmail())).toBe('AUTH_NOT_CONFIGURED');
    expect(await codeOf(admin.setPassword())).toBe('AUTH_NOT_CONFIGURED');
    expect(await codeOf(admin.deleteUser())).toBe('AUTH_NOT_CONFIGURED');
    expect(await codeOf(admin.getTokensValidAfter())).toBe('AUTH_NOT_CONFIGURED');
  });
});

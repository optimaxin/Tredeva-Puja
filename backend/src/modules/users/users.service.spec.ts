import { PERMISSIONS } from '../../db/schema/permissions.js';
import type { HttpException } from '@nestjs/common';
import { ClaimsService } from '../auth/claims.service.js';
import { FakeTokenVerifier } from '../auth/testing/fake-token-verifier.js';
import { createInMemoryIdentity } from './testing/in-memory.js';
import { createTestCrypto } from './testing/test-crypto.js';
import { UsersService } from './users.service.js';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';

function setup() {
  const mem = createInMemoryIdentity();
  const crypto = createTestCrypto();
  const writer = new FakeTokenVerifier();
  const service = new UsersService(mem.users, crypto, new ClaimsService(writer));
  return { mem, crypto, writer, service };
}

describe('UsersService.createSession: email+password is login only', () => {
  const passwordToken = (uid: string) => ({
    uid,
    email: 'someone@example.com',
    phoneVerified: false,
    roleClaims: [],
    signInProvider: 'password',
  });

  it('a password token with no users row is refused and creates NOTHING', async () => {
    const { mem, service, writer } = setup();
    const err = (await service
      .createSession(passwordToken('fb-new'))
      .catch((e: unknown) => e)) as HttpException;
    expect(err.getStatus()).toBe(403);
    expect(err.getResponse()).toMatchObject({ code: 'PASSWORD_SIGNUP_DISABLED' });
    expect(mem.store.users).toHaveLength(0);
    expect(mem.store.roles).toHaveLength(0);
    expect(writer.claimWrites).toEqual([]);
  });

  it('a password token for an existing user (admin-issued login) works and keeps its roles', async () => {
    const { mem, service } = setup();
    const seeded = mem.users.seedUser('fb-pandit', ['customer', 'pandit']);
    const me = await service.createSession(passwordToken('fb-pandit'));
    expect(me.id).toBe(seeded.id);
    expect(me.roles).toEqual(expect.arrayContaining(['customer', 'pandit']));
    expect(mem.store.users).toHaveLength(1);
  });

  it.each(['google.com', 'phone', 'custom', 'anonymous', undefined])(
    'a %s token still creates the user on first call',
    async (provider) => {
      const { mem, service } = setup();
      const me = await service.createSession({
        uid: `fb-${String(provider)}`,
        phoneVerified: false,
        roleClaims: [],
        signInProvider: provider,
      });
      expect(me.roles).toEqual(['customer']);
      expect(mem.store.users).toHaveLength(1);
    },
  );
});

describe('UsersService.createSession', () => {
  it('creates the user with the customer role, encrypts PII and mirrors claims', async () => {
    const { mem, service, writer, crypto } = setup();
    const me = await service.createSession({
      uid: 'fb1',
      email: 'Asha@Example.com',
      phoneNumber: '+919876543210',
      name: 'Asha Rao',
      picture: 'https://example.com/a.png',
      phoneVerified: true,
      roleClaims: [],
    });
    expect(me).toMatchObject({
      firebaseUid: 'fb1',
      displayName: 'Asha Rao',
      email: 'Asha@Example.com',
      phone: '+919876543210',
      photoUrl: 'https://example.com/a.png',
      locale: 'en',
      roles: ['customer'],
    });
    expect(new Date(me.createdAt).toISOString()).toBe(me.createdAt);

    const stored = mem.store.users[0]!;
    expect(stored.emailEnc).toMatch(/^v1:/);
    expect(stored.emailEnc).not.toContain('Asha');
    expect(stored.phoneEnc).not.toContain('9876543210');
    expect(stored.emailHash).toBe(crypto.emailHash('asha@example.com'));
    expect(stored.phoneHash).toBe(crypto.phoneHash('+919876543210'));
    expect(writer.claimWrites).toEqual([{ firebaseUid: 'fb1', roles: ['customer'] }]);
  });

  it('is idempotent: one user, one role, no second claims write once the token has them', async () => {
    const { mem, service, writer } = setup();
    const first = await service.createSession({
      uid: 'fb1',
      email: 'a@b.in',
      phoneVerified: false,
      roleClaims: [],
    });
    const second = await service.createSession({
      uid: 'fb1',
      email: 'a@b.in',
      phoneVerified: false,
      roleClaims: ['customer'],
    });
    expect(second.id).toBe(first.id);
    expect(mem.store.users).toHaveLength(1);
    expect(mem.store.roles).toHaveLength(1);
    expect(writer.claimWrites).toHaveLength(1);
  });

  it('refreshes email/phone/photo from the token but keeps the display name', async () => {
    const { service } = setup();
    await service.createSession({
      uid: 'fb1',
      email: 'old@b.in',
      name: 'First',
      phoneVerified: false,
      roleClaims: [],
    });
    await service.updateMe(
      (await service.createSession({ uid: 'fb1', phoneVerified: false, roleClaims: [] })).id,
      {
        displayName: 'Chosen name',
      },
    );
    const me = await service.createSession({
      uid: 'fb1',
      email: 'new@b.in',
      phoneNumber: '+911234567890',
      name: 'Provider Name',
      phoneVerified: true,
      roleClaims: ['customer'],
    });
    expect(me.email).toBe('new@b.in');
    expect(me.phone).toBe('+911234567890');
    expect(me.displayName).toBe('Chosen name');
  });

  it('does not wipe stored email when a later token has none', async () => {
    const { service } = setup();
    await service.createSession({
      uid: 'fb1',
      email: 'keep@b.in',
      phoneVerified: false,
      roleClaims: [],
    });
    const me = await service.createSession({
      uid: 'fb1',
      phoneVerified: false,
      roleClaims: ['customer'],
    });
    expect(me.email).toBe('keep@b.in');
  });

  it('ignores non-http(s) photo urls and trims long names', async () => {
    const { service } = setup();
    const me = await service.createSession({
      uid: 'fb1',
      picture: 'javascript:alert(1)',
      name: 'x'.repeat(200),
      phoneVerified: false,
      roleClaims: [],
    });
    expect(me.photoUrl).toBeNull();
    expect(me.displayName).toHaveLength(80);
  });
});

describe('UsersService phone verification', () => {
  const PHONE = '+919876543210';
  const phoneToken = { uid: 'fb-phone', phoneNumber: PHONE, phoneVerified: true, roleClaims: [] };
  const googleToken = { uid: 'fb-g', email: 'g@b.in', phoneVerified: false, roleClaims: [] };
  const codeOf = async (p: Promise<unknown>) =>
    ((await p.catch((e: HttpException) => e)) as HttpException).getResponse() as { code: string };

  it('a phone-signup user is verified immediately', async () => {
    const { mem, service } = setup();
    const me = await service.createSession(phoneToken);
    expect(me.phoneVerified).toBe(true);
    expect(me.phoneVerifiedAt).toBe(mem.store.users[0]!.phoneVerifiedAt!.toISOString());
    expect(me.phone).toBe(PHONE);
  });

  it('a google user is not verified', async () => {
    const { service } = setup();
    const me = await service.createSession(googleToken);
    expect(me).toMatchObject({ phoneVerified: false, phoneVerifiedAt: null, phone: null });
  });

  it('a phone claim that is NOT OTP-backed is neither stored nor verified', async () => {
    const { mem, service } = setup();
    const me = await service.createSession({ ...googleToken, phoneNumber: PHONE });
    expect(me).toMatchObject({ phoneVerified: false, phoneVerifiedAt: null, phone: null });
    expect(mem.store.users[0]).toMatchObject({ phoneEnc: null, phoneHash: null });
  });

  it('a verified user stays verified (same timestamp) when a later token has no phone', async () => {
    const { service } = setup();
    const first = await service.createSession(phoneToken);
    const later = await service.createSession({
      uid: 'fb-phone',
      phoneVerified: false,
      roleClaims: [],
    });
    expect(later.phoneVerified).toBe(true);
    expect(later.phoneVerifiedAt).toBe(first.phoneVerifiedAt);
    expect(later.phone).toBe(PHONE);
    // ... and a non-OTP phone claim does not clear or change it either.
    const spoof = await service.createSession({
      uid: 'fb-phone',
      phoneNumber: '+911111111111',
      phoneVerified: false,
      roleClaims: [],
    });
    expect(spoof.phoneVerifiedAt).toBe(first.phoneVerifiedAt);
    expect(spoof.phone).toBe(PHONE);
  });

  it('a later OTP-backed session never overwrites the earliest timestamp', async () => {
    const { service } = setup();
    const first = await service.createSession(phoneToken);
    const again = await service.createSession(phoneToken);
    expect(again.phoneVerifiedAt).toBe(first.phoneVerifiedAt);
  });

  it('a google user becomes verified through a session once a phone is linked', async () => {
    const { service } = setup();
    await service.createSession(googleToken);
    const me = await service.createSession({
      ...googleToken,
      phoneNumber: PHONE,
      phoneVerified: true,
    });
    expect(me).toMatchObject({ phoneVerified: true, phone: PHONE });
  });

  describe('verifyPhone', () => {
    it('stores the phone (encrypted + blind index) and sets phone_verified_at', async () => {
      const { mem, crypto, service } = setup();
      const created = await service.createSession(googleToken);
      const me = await service.verifyPhone(created.id, {
        ...googleToken,
        phoneNumber: PHONE,
        phoneVerified: true,
      });
      expect(me).toMatchObject({ phoneVerified: true, phone: PHONE });
      expect(new Date(me.phoneVerifiedAt!).toISOString()).toBe(me.phoneVerifiedAt);
      const stored = mem.store.users[0]!;
      expect(stored.phoneEnc).toMatch(/^v1:/);
      expect(stored.phoneEnc).not.toContain('9876543210');
      expect(stored.phoneHash).toBe(crypto.phoneHash(PHONE));
    });

    it('is idempotent and keeps the earliest timestamp', async () => {
      const { service } = setup();
      const created = await service.createSession(googleToken);
      const token = { ...googleToken, phoneNumber: PHONE, phoneVerified: true };
      const first = await service.verifyPhone(created.id, token);
      const second = await service.verifyPhone(created.id, token);
      expect(second).toEqual(first);
    });

    it('400 PHONE_TOKEN_MISSING when the token has no OTP-backed phone', async () => {
      const { service } = setup();
      const created = await service.createSession(googleToken);
      for (const token of [
        googleToken,
        { ...googleToken, phoneNumber: PHONE, phoneVerified: false },
        { ...googleToken, phoneNumber: '  ', phoneVerified: true },
      ]) {
        const err = (await service
          .verifyPhone(created.id, token)
          .catch((e: HttpException) => e)) as HttpException;
        expect(err.getStatus()).toBe(400);
        expect(err.getResponse()).toMatchObject({ code: 'PHONE_TOKEN_MISSING' });
      }
      expect((await service.getMe(created.id)).phoneVerified).toBe(false);
    });

    it('404 USER_NOT_FOUND when the user row does not exist', async () => {
      const { service } = setup();
      const id = '00000000-0000-4000-8000-000000000000';
      expect(await codeOf(service.verifyPhone(id, phoneToken))).toEqual(
        expect.objectContaining({ code: 'USER_NOT_FOUND' }),
      );
    });
  });

  it('updateMe never changes phone_verified_at', async () => {
    const { mem, service } = setup();
    const me = await service.createSession(phoneToken);
    const before = mem.store.users[0]!.phoneVerifiedAt;
    await service.updateMe(me.id, { displayName: 'New', locale: 'hi' });
    expect(mem.store.users[0]!.phoneVerifiedAt).toBe(before);
    expect((await service.getMe(me.id)).phoneVerified).toBe(true);
  });
});

describe('UsersService profile', () => {
  it('getMe returns USER_NOT_FOUND for an unknown id', async () => {
    const { service } = setup();
    await expect(service.getMe('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      status: 404,
    });
    await service.getMe('00000000-0000-4000-8000-000000000000').catch((e: HttpException) => {
      expect((e.getResponse() as { code: string }).code).toBe('USER_NOT_FOUND');
    });
  });

  it('updateMe changes display name and locale', async () => {
    const { service } = setup();
    const me = await service.createSession({ uid: 'fb1', phoneVerified: false, roleClaims: [] });
    const updated = await service.updateMe(me.id, { displayName: 'Meera', locale: 'hi' });
    expect(updated).toMatchObject({ displayName: 'Meera', locale: 'hi' });
    expect((await service.getMe(me.id)).locale).toBe('hi');
  });

  it('returns null for PII that cannot be decrypted instead of failing the profile', async () => {
    const { mem, service } = setup();
    const me = await service.createSession({
      uid: 'fb1',
      email: 'a@b.in',
      phoneVerified: false,
      roleClaims: [],
    });
    mem.store.users[0]!.emailEnc = createTestCrypto().encrypt(PII_FIELDS.userEmail, 'a@b.in');
    expect((await service.getMe(me.id)).email).toBeNull();
  });
});

describe('UsersService feature permissions in Me', () => {
  it('a customer has none; staff get exactly their ticked set; admins get all', async () => {
    const { mem, service } = setup();
    const customer = mem.users.seedUser('c', ['customer']);
    const member = mem.users.seedUser('s', ['customer']);
    mem.users.seedStaff(member.id, ['users.view', 'pandits.view']);
    const boss = mem.users.seedUser('a', ['customer', 'admin']);
    const root = mem.users.seedUser('r', ['customer', 'super_admin']);

    expect((await service.getMe(customer.id)).permissions).toEqual([]);
    expect(await service.getMe(member.id)).toMatchObject({
      roles: ['customer', 'staff'],
      permissions: ['pandits.view', 'users.view'],
    });
    expect((await service.getMe(boss.id)).permissions).toEqual([...PERMISSIONS]);
    expect((await service.getMe(root.id)).permissions).toEqual([...PERMISSIONS]);
  });

  it('ignores stale permission rows of a user who is no longer staff', async () => {
    const { mem, service } = setup();
    const u = mem.users.seedUser('x', ['customer']);
    mem.store.permissions.push({
      userId: u.id,
      permission: 'pandits.approve',
      grantedBy: null,
      createdAt: new Date(),
    });
    expect((await service.getMe(u.id)).permissions).toEqual([]);
  });

  it('createSession (POST /auth/session) also reports permissions', async () => {
    const { mem, service } = setup();
    const staffUser = mem.users.seedUser('sess', ['customer']);
    mem.users.seedStaff(staffUser.id, ['training.manage']);
    const me = await service.createSession({ uid: 'sess', phoneVerified: false, roleClaims: [] });
    expect(me.permissions).toEqual(['training.manage']);
    expect(me.roles).toEqual(['customer', 'staff']);
  });
});

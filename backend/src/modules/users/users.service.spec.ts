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

describe('UsersService.createSession', () => {
  it('creates the user with the customer role, encrypts PII and mirrors claims', async () => {
    const { mem, service, writer, crypto } = setup();
    const me = await service.createSession({
      uid: 'fb1',
      email: 'Asha@Example.com',
      phoneNumber: '+919876543210',
      name: 'Asha Rao',
      picture: 'https://example.com/a.png',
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
    const first = await service.createSession({ uid: 'fb1', email: 'a@b.in', roleClaims: [] });
    const second = await service.createSession({
      uid: 'fb1',
      email: 'a@b.in',
      roleClaims: ['customer'],
    });
    expect(second.id).toBe(first.id);
    expect(mem.store.users).toHaveLength(1);
    expect(mem.store.roles).toHaveLength(1);
    expect(writer.claimWrites).toHaveLength(1);
  });

  it('refreshes email/phone/photo from the token but keeps the display name', async () => {
    const { service } = setup();
    await service.createSession({ uid: 'fb1', email: 'old@b.in', name: 'First', roleClaims: [] });
    await service.updateMe((await service.createSession({ uid: 'fb1', roleClaims: [] })).id, {
      displayName: 'Chosen name',
    });
    const me = await service.createSession({
      uid: 'fb1',
      email: 'new@b.in',
      phoneNumber: '+911234567890',
      name: 'Provider Name',
      roleClaims: ['customer'],
    });
    expect(me.email).toBe('new@b.in');
    expect(me.phone).toBe('+911234567890');
    expect(me.displayName).toBe('Chosen name');
  });

  it('does not wipe stored email when a later token has none', async () => {
    const { service } = setup();
    await service.createSession({ uid: 'fb1', email: 'keep@b.in', roleClaims: [] });
    const me = await service.createSession({ uid: 'fb1', roleClaims: ['customer'] });
    expect(me.email).toBe('keep@b.in');
  });

  it('ignores non-http(s) photo urls and trims long names', async () => {
    const { service } = setup();
    const me = await service.createSession({
      uid: 'fb1',
      picture: 'javascript:alert(1)',
      name: 'x'.repeat(200),
      roleClaims: [],
    });
    expect(me.photoUrl).toBeNull();
    expect(me.displayName).toHaveLength(80);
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
    const me = await service.createSession({ uid: 'fb1', roleClaims: [] });
    const updated = await service.updateMe(me.id, { displayName: 'Meera', locale: 'hi' });
    expect(updated).toMatchObject({ displayName: 'Meera', locale: 'hi' });
    expect((await service.getMe(me.id)).locale).toBe('hi');
  });

  it('returns null for PII that cannot be decrypted instead of failing the profile', async () => {
    const { mem, service } = setup();
    const me = await service.createSession({ uid: 'fb1', email: 'a@b.in', roleClaims: [] });
    mem.store.users[0]!.emailEnc = createTestCrypto().encrypt(PII_FIELDS.userEmail, 'a@b.in');
    expect((await service.getMe(me.id)).email).toBeNull();
  });
});

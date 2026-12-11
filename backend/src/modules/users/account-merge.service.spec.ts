import type { HttpException } from '@nestjs/common';
import type { VerifiedToken, AuthUser } from '../auth/auth.types.js';
import type { FirebaseAdminService } from '../auth/firebase-admin.service.js';
import { TokenVerificationError } from '../auth/token-verifier.js';
import { AccountMergeService } from './account-merge.service.js';
import { createInMemoryIdentity } from './testing/in-memory.js';

const NOW = 1_000_000;
const ownerToken = (over: Partial<VerifiedToken> = {}): VerifiedToken => ({
  uid: 'fb-owner',
  phoneNumber: '+919876543210',
  phoneVerified: true,
  roleClaims: [],
  signInProvider: 'phone',
  authTime: NOW - 10,
  ...over,
});

function setup(opts: { verify?: () => Promise<VerifiedToken>; absorb?: () => Promise<string> } = {}) {
  const mem = createInMemoryIdentity();
  const current = mem.users.seedUser('fb-google', ['customer']);
  const firebase = {
    adminAuth: () => ({}),
    verify: opts.verify ?? (() => Promise.resolve(ownerToken())),
    absorbUser: opts.absorb ?? (() => Promise.resolve('custom-token')),
  } as unknown as FirebaseAdminService;
  const service = new AccountMergeService(mem.users, firebase);
  const user = { id: current.id, firebaseUid: 'fb-google' } as AuthUser;
  const token: VerifiedToken = { uid: 'fb-google', phoneVerified: false, roleClaims: [] };
  const run = () => service.mergeIntoPhoneOwner(user, token, 'owner-token', () => NOW);
  return { mem, current, run };
}

const code = async (p: Promise<unknown>) =>
  ((await p.catch((e: unknown) => e)) as HttpException).getResponse();

describe('AccountMergeService', () => {
  it('re-points the profile to the owning account and returns the custom token', async () => {
    const { mem, current, run } = setup();
    await expect(run()).resolves.toEqual({ customToken: 'custom-token' });
    expect(mem.store.users.find((u) => u.id === current.id)?.firebaseUid).toBe('fb-owner');
  });

  it('refuses a stale owner sign-in', async () => {
    const { run } = setup({ verify: () => Promise.resolve(ownerToken({ authTime: NOW - 3600 })) });
    expect(await code(run())).toMatchObject({ code: 'MERGE_TOKEN_INVALID' });
  });

  it('refuses a token that is not an OTP phone sign-in', async () => {
    const { run } = setup({
      verify: () => Promise.resolve(ownerToken({ signInProvider: 'google.com' })),
    });
    expect(await code(run())).toMatchObject({ code: 'MERGE_TOKEN_INVALID' });
  });

  it('maps an invalid token to MERGE_TOKEN_INVALID', async () => {
    const { run } = setup({ verify: () => Promise.reject(new TokenVerificationError('invalid')) });
    expect(await code(run())).toMatchObject({ code: 'MERGE_TOKEN_INVALID' });
  });

  it('refuses when the owning account already has a profile here, changing nothing', async () => {
    const { mem, current, run } = setup();
    mem.users.seedUser('fb-owner', ['customer']);
    expect(await code(run())).toMatchObject({ code: 'ACCOUNT_MERGE_CONFLICT' });
    expect(mem.store.users.find((u) => u.id === current.id)?.firebaseUid).toBe('fb-google');
  });

  it('reverts the profile re-key when Firebase fails', async () => {
    const { mem, current, run } = setup({ absorb: () => Promise.reject(new Error('boom')) });
    expect(await code(run())).toMatchObject({ code: 'ACCOUNT_MERGE_FAILED' });
    expect(mem.store.users.find((u) => u.id === current.id)?.firebaseUid).toBe('fb-google');
  });
});
